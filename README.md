# goldenholisticcare.com

Static rebuild of the Golden Holistic Care website (previously WordPress + Astra/Elementor; domain lapsed and was renewed in Route 53, Dec 2026).

- **Hosting:** GitHub → AWS Amplify (static, no build step), behind Cloudflare
- **Forms:** Contact + Appointment request → Lambda Function URL → Brevo transactional email
- **Spam protection:** Cloudflare Turnstile + honeypot field
- **Pages:** `index`, `about` (incl. `#mission`), `services`, `appointments`, `contact`, `404`
- **Images:** Pexels (free license, no attribution required), compressed in `site/assets/img/`

```
site/                 ← Amplify publishes this folder
  assets/css/styles.css
  assets/js/config.js ← set formEndpoint + turnstileSiteKey here
  assets/js/main.js
  assets/img/
backend/contact-form/index.mjs   ← Lambda (Node.js 22, no dependencies)
amplify.yml                      ← static build spec
customHttp.yml                   ← security + cache headers
amplify-redirects.json           ← old WordPress URLs → new pages
```

> Use an explicit profile for every command, e.g. `export AWS_PROFILE=goldenholistic-manager`
> (create the IAM user with `eric-cli` first, per the usual `{project}-manager` convention).

---

## 1. Cloudflare in front of the domain

1. Cloudflare → **Add a site** → `goldenholisticcare.com` (Free plan). Note the two assigned nameservers.
2. Point the Route 53 registration at Cloudflare:
   ```bash
   aws route53domains update-domain-nameservers --region us-east-1 \
     --domain-name goldenholisticcare.com \
     --nameservers Name=XXXX.ns.cloudflare.com Name=YYYY.ns.cloudflare.com
   ```
3. Wait for Cloudflare to show the zone **Active**. If Route 53 created a hosted zone for this domain on renewal, delete it after cutover (saves $0.50/month).
4. SSL/TLS → **Full (strict)**. Turn on **Always Use HTTPS**.

## 2. GitHub + Amplify

```bash
cd goldenholisticcare
git init && git add . && git commit -m "Golden Holistic Care static site"
gh repo create EricObiri/goldenholisticcare --private --source . --push
```

Amplify console → **Create app** → GitHub → `EricObiri/goldenholisticcare`, branch `main`. It picks up `amplify.yml` (publishes `site/`) and `customHttp.yml`.

Old-URL redirects and the 404 page:
```bash
aws amplify update-app --app-id <APP_ID> --custom-rules file://amplify-redirects.json
```

Custom domain:
```bash
aws amplify create-domain-association --app-id <APP_ID> \
  --domain-name goldenholisticcare.com \
  --sub-domain-settings prefix=,branchName=main prefix=www,branchName=main
aws amplify get-domain-association --app-id <APP_ID> --domain-name goldenholisticcare.com
```
Add the records it returns to Cloudflare DNS **as DNS only (grey cloud)**:
- the ACM verification CNAME (`_xxxx.goldenholisticcare.com` → `_yyyy.acm-validations.aws`). **Leave it DNS-only permanently**, because certificate renewals depend on it.
- `@` CNAME → `xxxx.cloudfront.net` (Cloudflare flattens the apex)
- `www` CNAME → `xxxx.cloudfront.net`

When the domain status is **AVAILABLE**, you can switch `@` and `www` to **Proxied** (orange cloud).

## 3. Brevo (sending domain + API key)

1. Brevo → **Senders, Domains & Dedicated IPs → Domains → Add a domain** → `goldenholisticcare.com`.
2. Brevo lists the records to add: the `brevo-code` TXT, the DKIM records, and a DMARC TXT if none exists. Add each one in Cloudflare as **DNS only**, exactly as shown, then click **Authenticate**.
3. **Senders → Add a sender**: `website@goldenholisticcare.com`, name "Golden Holistic Care Website".
4. **SMTP & API → API Keys → Generate**. This becomes the Lambda's `BREVO_API_KEY`.

## 4. Cloudflare Turnstile

Cloudflare → **Turnstile → Add widget** → hostnames `goldenholisticcare.com`, `www.goldenholisticcare.com` (add the `*.amplifyapp.com` preview host while testing), mode **Managed**.
- **Site key** → `site/assets/js/config.js` → `turnstileSiteKey`
- **Secret key** → Lambda env `TURNSTILE_SECRET`

## 5. Form Lambda

```bash
cd backend/contact-form && zip -j ../contact-form.zip index.mjs && cd ../..

aws iam create-role --role-name goldenholistic-contact-form-role \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name goldenholistic-contact-form-role \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

aws lambda create-function --region us-east-1 \
  --function-name goldenholistic-contact-form \
  --runtime nodejs22.x --handler index.handler --timeout 10 --memory-size 256 \
  --role arn:aws:iam::<ACCOUNT_ID>:role/goldenholistic-contact-form-role \
  --zip-file fileb://backend/contact-form.zip \
  --environment 'Variables={BREVO_API_KEY=xkeysib-...,SENDER_EMAIL=website@goldenholisticcare.com,TO_EMAIL=<practice inbox>,TURNSTILE_SECRET=0x...}'
```

Create the Function URL. The easiest route is the console: Lambda → Configuration → **Function URL → Create**, Auth type **NONE**, enable **CORS** with:
- Allow origin: `https://goldenholisticcare.com`, `https://www.goldenholisticcare.com` (plus the Amplify preview URL while testing)
- Allow methods: `POST`
- Allow headers: `content-type`
- Max age: `86400`

The console adds the public-invoke resource policy for you. If you create the URL from the CLI instead and requests return **403 Forbidden**, check the function's resource-based policy; AWS now requires the public permissions that the console adds.

Put the URL in `site/assets/js/config.js` → `formEndpoint`, commit, and push. If the URL is outside us-east-1, update the `connect-src` host in `customHttp.yml`.

Optional: cap abuse with `aws lambda put-function-concurrency --function-name goldenholistic-contact-form --reserved-concurrent-executions 5`. This only works if the account's unreserved concurrency stays at 10 or more.

Updating later:
```bash
cd backend/contact-form && zip -j ../contact-form.zip index.mjs && cd ../..
aws lambda update-function-code --function-name goldenholistic-contact-form --zip-file fileb://backend/contact-form.zip
```

## 6. Test

- Submit both forms on the live domain. Each should show a green confirmation, and the email should arrive at `TO_EMAIL` with Reply-To set to the sender.
- Lambda logs record only the status (never submission content).
- Visit `/our-services`, `/send-us-a-message` and `/about-us`; each should 301 to its new page.

## Privacy note (mental health practice)

Brevo is a general email relay. Before any health information goes through it, confirm whether Brevo will sign a HIPAA BAA. Both forms ask visitors **not** to include medical details and collect only contact and scheduling information. Clinical intake belongs in the practice's EHR or patient portal.

## Editing content

Pages are plain HTML and the header and footer are repeated on each page, so update all six files when you change navigation or contact details. The condition cards live in `services.html` (all 21) and `index.html` (6 featured).

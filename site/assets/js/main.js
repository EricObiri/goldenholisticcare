(function () {
  "use strict";
  document.documentElement.classList.remove("no-js");
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Mobile nav
  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("site-nav");
  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  // Parallax: translate background layers as their section scrolls through the viewport
  var layers = Array.prototype.slice.call(document.querySelectorAll(".parallax-media"));
  if (layers.length && !reduceMotion) {
    var ticking = false;
    var update = function () {
      var vh = window.innerHeight;
      layers.forEach(function (el) {
        var r = el.parentElement.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) return;
        var progress = (r.top + r.height / 2 - vh / 2) / (vh + r.height); // about -0.5..0.5
        el.style.transform = "translate3d(0," + (progress * -30).toFixed(2) + "%,0)";
      });
      ticking = false;
    };
    window.addEventListener("scroll", function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
    }, { passive: true });
    window.addEventListener("resize", update);
    update();
  }

  // Hero slideshow
  var slides = Array.prototype.slice.call(document.querySelectorAll(".hero-slide"));
  var dots = Array.prototype.slice.call(document.querySelectorAll(".hero-dots button"));
  if (slides.length > 1) {
    var current = 0, timer = null;
    var show = function (i) {
      slides[current].classList.remove("active");
      if (dots[current]) dots[current].removeAttribute("aria-current");
      current = (i + slides.length) % slides.length;
      slides[current].classList.add("active");
      if (dots[current]) dots[current].setAttribute("aria-current", "true");
    };
    var start = function () { timer = window.setInterval(function () { show(current + 1); }, 6000); };
    dots.forEach(function (d, i) {
      d.addEventListener("click", function () { window.clearInterval(timer); show(i); start(); });
    });
    start();
  }

  // Reveal on scroll
  var reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      });
    }, { rootMargin: "0px 0px -8% 0px" });
    reveals.forEach(function (el) { io.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add("in"); });
  }

  // Counters
  var counters = document.querySelectorAll("[data-count]");
  var runCounter = function (el) {
    var target = parseInt(el.getAttribute("data-count"), 10);
    if (reduceMotion) { el.textContent = target; return; }
    var start = null;
    var step = function (ts) {
      if (!start) start = ts;
      var p = Math.min((ts - start) / 1600, 1);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  };
  if ("IntersectionObserver" in window) {
    var co = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { runCounter(e.target); co.unobserve(e.target); }
      });
    });
    counters.forEach(function (el) { co.observe(el); });
  } else {
    counters.forEach(runCounter);
  }

  // Condition filters (services page)
  var filters = document.querySelectorAll(".filter");
  if (filters.length) {
    filters.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var cat = btn.getAttribute("data-filter");
        filters.forEach(function (b) { b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
        document.querySelectorAll(".condition").forEach(function (card) {
          card.hidden = !(cat === "all" || card.getAttribute("data-cat") === cat);
        });
      });
    });
  }

  // Footer year
  document.querySelectorAll("[data-year]").forEach(function (el) { el.textContent = new Date().getFullYear(); });

  // Forms → Lambda (Brevo)
  var cfg = window.GHC_CONFIG || {};
  var forms = document.querySelectorAll("form[data-ghc-form]");
  if (forms.length && cfg.turnstileSiteKey) {
    forms.forEach(function (f) {
      var slot = f.querySelector(".cf-turnstile");
      if (slot) slot.setAttribute("data-sitekey", cfg.turnstileSiteKey);
    });
    var s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    s.async = true; s.defer = true;
    document.head.appendChild(s);
  } else {
    document.querySelectorAll(".cf-turnstile").forEach(function (el) { el.remove(); });
  }

  forms.forEach(function (form) {
    var status = form.querySelector(".form-status");
    var button = form.querySelector("button[type=submit]");
    var say = function (kind, msg) { status.className = "form-status " + kind; status.textContent = msg; };

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!form.reportValidity()) return;

      var data = {};
      new FormData(form).forEach(function (value, key) {
        if (key === "cf-turnstile-response") return;
        if (data[key] !== undefined) {
          data[key] = [].concat(data[key], value);
        } else {
          data[key] = value;
        }
      });
      var tokenEl = form.querySelector("[name='cf-turnstile-response']");
      var payload = {
        formType: form.getAttribute("data-ghc-form"),
        fields: data,
        turnstileToken: tokenEl ? tokenEl.value : ""
      };

      if (!cfg.formEndpoint) {
        say("err", "Online messages aren't connected yet. Please call us at (562) 400-6047.");
        return;
      }
      button.disabled = true;
      var label = button.innerHTML;
      button.textContent = "Sending…";

      fetch(cfg.formEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) throw new Error(body.error || "Request failed");
        });
      }).then(function () {
        form.reset();
        say("ok", form.getAttribute("data-success") || "Thank you — your message has been sent. We'll be in touch soon.");
        if (window.turnstile) window.turnstile.reset();
      }).catch(function () {
        say("err", "Sorry, something went wrong sending your message. Please call us at (562) 400-6047.");
        if (window.turnstile) window.turnstile.reset();
      }).then(function () {
        button.disabled = false;
        button.innerHTML = label;
      });
    });
  });
})();

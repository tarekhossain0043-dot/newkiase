"use client";

import { useEffect } from "react";\nimport { toast } from "react-toastify";

export default function StorefrontRuntime() {
  useEffect(() => {
    let active = true;
    fetch("/api/storefront/settings", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (!active) return;
        const appearance = data.appearance || {};
        const dark = appearance.theme === "dark";
        const root = document.documentElement;
        root.dataset.theme = dark ? "dark" : "light";
        root.style.setProperty("--paper", appearance.page_background || (dark ? "#171717" : "#f7f6f1"));
        root.style.setProperty("--ink", appearance.text_color || (dark ? "#f5f5f5" : "#24241f"));
        root.style.setProperty("--muted", appearance.muted_color || (dark ? "#b5b5b5" : "#77766f"));
        root.style.setProperty("--purple", appearance.primary_color || "#5b4bdb");
        root.style.setProperty("--lime", appearance.accent_color || "#d8ed8b");
        root.style.setProperty("--card", appearance.card_background || (dark ? "#242424" : "#ffffff"));
        root.style.setProperty("--store-radius", appearance.border_radius || "4px");
        if (appearance.font_family) root.style.setProperty("--store-font", appearance.font_family);
        document.body.style.backgroundImage = appearance.page_background_image ? `linear-gradient(${appearance.theme === "dark" ? "rgba(0,0,0,.72)" : "rgba(255,255,255,.68)"}, ${appearance.theme === "dark" ? "rgba(0,0,0,.72)" : "rgba(255,255,255,.68)"}), url("${String(appearance.page_background_image).replace(/"/g, "%22")}")` : "none";
        document.body.style.backgroundAttachment = "fixed";
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (window.location.pathname.startsWith("/admin") || window.matchMedia("(pointer: fine)").matches === false || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    document.body.classList.add("has-nexora-cursor");
    const ring = document.createElement("div");
    const dot = document.createElement("div");
    const ripple = document.createElement("div");
    ring.className = "nexora-cursor-ring";
    dot.className = "nexora-cursor-dot";
    ripple.className = "nexora-cursor-ripple";
    ring.setAttribute("aria-hidden", "true");
    dot.setAttribute("aria-hidden", "true");
    ripple.setAttribute("aria-hidden", "true");
    ring.append(dot);
    document.body.append(ripple, ring);
    // Position the cursor directly on pointer events. No RAF easing, magnetic offset,
    // or horizontal drift: hover animations only scale around the exact center.
    ring.style.left = `${window.innerWidth / 2}px`;
    ring.style.top = `${window.innerHeight / 2}px`;
    ring.style.transform = "translate(-50%, -50%)";
    const move = (event: PointerEvent) => {
      ring.style.left = `${event.clientX}px`;
      ring.style.top = `${event.clientY}px`;
    };
    const down = (event: PointerEvent) => {
      ring.classList.add("is-pressed");
      dot.classList.add("is-pressed");
      ripple.style.left = `${event.clientX}px`;
      ripple.style.top = `${event.clientY}px`;
      ripple.classList.remove("is-active");
      void ripple.offsetWidth;
      ripple.classList.add("is-active");
    };
    const up = () => {
      ring.classList.remove("is-pressed");
      dot.classList.remove("is-pressed");
    };
    const over = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      const interactive = !!target?.closest("a,button,[role='button'],input,select,textarea,label");
      ring.classList.toggle("is-interactive", interactive);
      dot.classList.toggle("is-interactive", interactive);
    };
    const hide = () => ring.classList.add("is-hidden");
    const show = () => ring.classList.remove("is-hidden");
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerover", over, { passive: true });
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    document.addEventListener("mouseleave", hide);
    document.addEventListener("mouseenter", show);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerover", over);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
      document.removeEventListener("mouseleave", hide);
      document.removeEventListener("mouseenter", show);
      ring.remove(); ripple.remove();
      document.body.classList.remove("has-nexora-cursor");
    };
  }, []);


  useEffect(() => {
    if (window.location.pathname.startsWith("/admin")) return;
    let active = true;
    let timer: ReturnType<typeof window.setTimeout> | undefined;
    let interval: ReturnType<typeof window.setInterval> | undefined;
    const display = async () => {
      try {
        const response = await fetch("/api/storefront/settings", { cache: "no-store" });
        const data = await response.json();
        if (!active || !response.ok) return;
        const config = data.sale_toast || {};
        if (!config.enabled) return;
        const intervalMs = Math.max(15, Math.min(3600, Number(config.interval_seconds) || 45)) * 1000;
        const key = "nexora-sale-toast-last-shown";
        const last = Number(sessionStorage.getItem(key) || 0);
        const wait = Math.max(0, intervalMs - (Date.now() - last));
        const show = () => {
          if (!active || document.visibilityState === "hidden") return;
          const message = [config.title, config.discount_text, config.message].filter(Boolean).join(" · ");
          toast.info(message, { toastId: "nexora-sale-promotion", autoClose: Math.max(2000, Math.min(15000, Number(config.duration_ms) || 5000)), position: config.position || "bottom-right", className: "sale-promotion-toast" });
          sessionStorage.setItem(key, String(Date.now()));
        };
        timer = window.setTimeout(() => {
          show();
          interval = window.setInterval(show, intervalMs);
        }, wait);
      } catch { /* Storefront remains usable if settings cannot be loaded. */ }
    };
    display();
    return () => { active = false; if (timer) window.clearTimeout(timer); if (interval) window.clearInterval(interval); };
  }, []);
  return null;
}

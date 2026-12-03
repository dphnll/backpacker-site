/*
 * WIWI Tours prototype — rendering and interactions.
 * Content comes from data.js (texts as { en, ka, ru }), interface text from
 * i18n.js. No build step, no framework: open index.html through any static server.
 *
 * URL: ?tour=<id>&lang=<en|ka|ru>. Changing language re-renders in place and
 * keeps the tour, open days, selected activity, map view and scroll position.
 */
(() => {
  const DATA = window.WIWI_DATA;
  const UI = window.WIWI_I18N;
  const LANGS = window.WIWI_LANGS;
  const L_ = window.L; // Leaflet, named apart from the L() text helper below

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Jump without animation. `behavior: "instant"` is not accepted by every browser, so
  // the page's smooth scrolling is switched off for the jump instead.
  function jumpTo(y) {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, y);
    root.style.scrollBehavior = previous;
  }

  // ---------- language ----------
  const isLang = (code) => LANGS.some((l) => l.code === code);
  const requestedLang = new URLSearchParams(location.search).get("lang");
  let lang = isLang(requestedLang) ? requestedLang : "en";
  let enquiryStatusKey = null;

  function t(key, vars = {}) {
    const text = UI[lang][key] ?? UI.en[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? "");
  }
  // A content field: { en, ka, ru } → current language; plain strings are names, times or URLs.
  const L = (value) => (value == null ? "" : typeof value === "string" ? value : value[lang] ?? value.en ?? "");
  // Recurring terms may be a dictionary key (topic.*, flag.*) or an inline { en, ka, ru }.
  const term = (kind, value) => (typeof value === "string" ? t(`${kind}.${value}`) : L(value));
  const region = (key) => t(`region.${key}`);
  const externalUrl = (value) => (typeof value === "string" && /^https:\/\/[^\s"']+$/.test(value) ? value : null);

  function urlWith(changes) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || (key === "lang" && value === "en")) url.searchParams.delete(key);
      else url.searchParams.set(key, value);
    }
    return url;
  }

  // Public snapshot routes on the verified UVAMO! origin only.
  const UVAMO_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  const UVAMO_SET = new RegExp(`^https://app\\.uvamo\\.cc/tasting/${UVAMO_ID}/?$`, "i");
  const UVAMO_WINE = new RegExp(`^https://app\\.uvamo\\.cc/tasting/${UVAMO_ID}/wine/(0|[1-9]\\d*)/?$`, "i");

  // ---------- icons (inline, no icon font) ----------
  const ICONS = {
    wine: '<path d="M8 3h8l-.6 5.2a3.4 3.4 0 0 1-6.8 0L8 3Z"/><path d="M12 12v7M8.5 21h7"/>',
    food: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 3c-1.7 1.3-2.5 3.3-2.5 6 0 1.4.9 2.5 2.5 2.5V21"/>',
    transport: '<rect x="4" y="5" width="16" height="11" rx="2.5"/><path d="M4 11h16M8 19v-3M16 19v-3"/>',
    stay: '<path d="M3 18V8M3 14h18v4M21 14v-2.5A2.5 2.5 0 0 0 18.5 9H11v5"/><circle cx="7" cy="11" r="1.6"/>',
    excursion: '<path d="M4 20h16M6 20V10l6-5 6 5v10M10 20v-5h4v5"/>',
    other: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>',
    pin: '<path d="M12 21s-6-5.4-6-10a6 6 0 0 1 12 0c0 4.6-6 10-6 10Z"/><circle cx="12" cy="11" r="2"/>',
    person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    map: '<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z"/><path d="M9 4v14M15 6v14"/>',
    zoom: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4M8 10.5h5m-2.5-2.5v5"/>',
    website: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/>',
    facebook: '<path fill="currentColor" stroke="none" d="M14 21v-8h2.7l.5-3H14V8.3c0-.9.3-1.6 1.7-1.6H17V4.1c-.6-.1-1.5-.2-2.4-.2-2.5 0-4.2 1.5-4.2 4.2V10H8v3h2.4v8H14Z"/>',
  };
  const icon = (name, cls = "icon") =>
    `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.other}</svg>`;
  const statusChip = (status) => `<span class="status status-${esc(status)}">${esc(t(`status.${status}`))}</span>`;


  // ---------- per-tour state ----------
  const routable = DATA.tours.filter((x) => (x.days || []).length);
  let tour = null;
  let activities = [];
  let byId = new Map();
  let mappedPlaces = [];
  let activeId = null;
  const activitiesAt = (placeId) => activities.filter((a) => a.place === placeId || a.sights?.includes(placeId));
  const activitiesWith = (personId) => activities.filter((a) => (a.people || []).includes(personId));

  const daysLabel = (placeId) => {
    const days = [...new Set(activitiesAt(placeId).map((a) => a.day))].sort((x, y) => x - y);
    const contiguous = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
    return days.length > 1 && contiguous ? `${days[0]}–${days[days.length - 1]}` : days.join("·");
  };

  // ---------- map state (used by both chrome and route rendering) ----------
  let map = null;
  let fitted = false;
  let zoomControl = null;
  const markers = new Map();
  const notice = $("#mapNotice");
  let noticeKey = null;

  // =====================================================================
  // Page chrome: everything outside the selected tour's route.
  // =====================================================================
  function renderChrome() {
    document.documentElement.lang = LANGS.find((l) => l.code === lang).html;
    document.title = t("meta.title");
    $('meta[name="description"]').setAttribute("content", t("meta.description"));
    for (const el of $$("[data-i18n]")) el.textContent = t(el.dataset.i18n);
    for (const el of $$("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
    // Logos are plain links to the home page in the current language: an ordinary page
    // load, not intercepted by script, so they work whatever state the page is in.
    const home = urlWith({ tour: null });
    home.hash = "";
    for (const el of $$("a[data-logo]")) el.setAttribute("href", home.pathname + home.search);

    $("#langs").innerHTML = LANGS.map(
      (l) => `<a href="${esc(urlWith({ lang: l.code, tour: page === "tour" ? tour.id : null }).toString())}" data-lang="${l.code}" lang="${l.html}" hreflang="${l.html}" title="${esc(l.name)}"${l.code === lang ? ' aria-current="true"' : ""}>${l.label}</a>`,
    ).join("");

    $("#tours").innerHTML = DATA.tours.map(tourCard).join("");

    $("#footerLinks").innerHTML = (DATA.footerLinks || [])
      .map((l) => ({ ...l, url: L(l.url) }))
      .filter((l) => /^https:\/\/[^\s"]+$/.test(l.url))
      .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(t(l.label))}</a>`)
      .join("");
    const credit = DATA.footerCredit;
    const creditUrl = credit && L(credit.url);
    const creditOk = !!creditUrl && /^https:\/\/[^\s"]+$/.test(creditUrl);
    $("#footerCredit").hidden = !creditOk;
    $("#footerCredit").innerHTML = creditOk ? `<a href="${esc(creditUrl)}" target="_blank" rel="noopener">${esc(t(credit.label))}</a>` : "";
    $("#detail-close").setAttribute("aria-label", t("action.close"));
    $("#profile-photo-close").setAttribute("aria-label", t("action.close"));
    $("#enquiry-close").setAttribute("aria-label", t("action.close"));
    if (enquiryStatusKey) $("#enquiry-status").textContent = t(enquiryStatusKey);
    if (noticeKey) notice.textContent = t(noticeKey);
    if (map) {
      zoomControl?.remove();
      addZoomControl();
    }
  }

  function tourCard(x) {
    const hasRoute = (x.days || []).length > 0;
    let duration = "";
    if (hasRoute) {
      const n = x.days.length;
      const formatter = new Intl.NumberFormat(lang, { style: "unit", unit: "day", unitDisplay: "long" });
      // Some browsers lack Georgian Intl data and fall back to the browser's language.
      duration = formatter.resolvedOptions().locale === lang ? formatter.format(n) : t("tours.duration", { n });
    }
    const action = hasRoute
      ? `<a class="btn" href="${esc(urlWith({ tour: x.id }).search)}#route" data-tour="${esc(x.id)}">${esc(t("tours.open"))}</a>`
      : "";
    const mapped = heroJourneys.find((journey) => journey.tour.id === x.id);
    return `
      <article class="tour tour-${esc(x.id)}${mapped ? " has-hero-map" : ""}" ${mapped ? `style="--journey-color:${mapped.tour.mapColor}"` : ""} id="tour-${esc(x.id)}" aria-labelledby="tour-${esc(x.id)}-title">
        <div class="tour-body">
          <div class="tour-top">
            <span class="tour-region">${esc(L(x.region))}</span>
            ${duration ? `<span class="tour-duration">${esc(duration)}</span>` : statusChip(x.status)}
          </div>
          <h3 id="tour-${esc(x.id)}-title">${esc(L(x.title))}</h3>
          <p>${esc(L(x.summary))}</p>
          <div class="tour-actions">
            ${action}
            <button type="button" class="btn btn-ghost" data-enquiry-open data-enquiry-journey="${esc(x.id)}">${esc(t("enquiry.cta"))}</button>
          </div>
        </div>
      </article>`;
  }

  // =====================================================================
  // Route of the selected tour.
  // =====================================================================
  const activityWineHost = (a) => a.people?.length === 1 ? DATA.people[a.people[0]] : null;
  const hasWineOverview = (a) => {
    if (a.wine) return true;
    if (a.type !== "wine") return false;
    const collection = activityWineHost(a)?.uvamo;
    return UVAMO_SET.test(collection?.set || "") || collection?.wines?.some((wine) => UVAMO_WINE.test(wine.url));
  };

  // Legacy activity links also require a complete public tasting URL.
  const uvamoLinks = (a) => {
    const links = a.links || {};
    const set = links.uvamoSet;
    return {
      wine: links.uvamoWine && UVAMO_WINE.test(links.uvamoWine) ? links.uvamoWine : null,
      set: set && UVAMO_SET.test(set) ? set : null,
    };
  };

  const seeWine = (a) =>
    hasWineOverview(a) ? `<button type="button" class="action action-see-wine" data-wine="${esc(a.id)}">${icon("wine")}${esc(t("action.seeWine"))}</button>` : "";
  const typeTile = (a) =>
    hasWineOverview(a)
      ? `<button type="button" class="activity-tile" data-wine="${esc(a.id)}" aria-label="${esc(t("action.seeWine"))}">${icon(a.type)}<small>${esc(t(`type.${a.type}`))}</small></button>`
      : `<div class="activity-tile" aria-hidden="true">${icon(a.type)}<small>${esc(t(`type.${a.type}`))}</small></div>`;

  const mapAction = (a, place) =>
    place && place.coord
      ? `<button type="button" class="action" data-map="${esc(a.id)}">${icon("map")}${esc(t("action.map"))}<span class="approx-tag">${esc(t("map.approxTag"))}</span></button>`
      : "";

  const timeText = (a) => L(a.time);
  const activityMeta = (a) => {
    const time = timeText(a);
    const hasSpecificNote = a.status === "to-confirm" && a.flags?.length;
    const status = a.status === "draft" || hasSpecificNote ? "" : statusChip(a.status);
    return `<div class="activity-top">
      <span class="category-chip">${esc(t(`type.${a.type}`))}</span>
      ${time ? `<span class="activity-time">${esc(time)}</span>` : ""}
      ${status}
    </div>`;
  };
  const flagLines = (a) => (a.flags || []).map((f) => `<li class="flag-line flag-line-confirm">${esc(term("flag", f))}</li>`);

  // Sights of an excursion: a compact grid of photo cards. Each card opens the
  // existing About the place dialog (photo, short story, map); no long text here.
  const sightGrid = (a) => {
    if (!a.sights?.length) return "";
    const cards = a.sights.map((id) => {
      const p = DATA.places[id];
      return `<li><button type="button" class="sight-card" data-place="${esc(id)}">
          <span class="sight-photo">${p.photo ? `<img src="${esc(p.photo)}" alt="" loading="lazy" decoding="async" />` : icon("pin")}</span>
          <span class="sight-text"><span class="sight-name">${esc(L(p.name))}</span><span class="sight-line">${esc(L(p.summary))}</span></span>
        </button></li>`;
    }).join("");
    const note = a.sightNote ? `<p class="sight-note${a.sightChoice ? " is-choice" : ""}">${esc(L(a.sightNote))}</p>` : "";
    return `<div class="sights">${note}<ul class="sight-grid" data-count="${a.sights.length}">${cards}</ul></div>`;
  };

  // Breakfasts, transfers, check-ins: one line, no repeated buttons.
  function compactCard(a, place) {
    const where = place
      ? `${icon("pin")}<button type="button" class="link-btn" data-place="${esc(a.place)}">${esc(L(place.name))}</button><span class="muted">· ${esc(region(place.region))}</span>`
      : a.route
        ? `${icon("transport")}<span>${esc(L(a.route))}</span>`
        : "";
    const flags = flagLines(a).join("");
    return `
      <article class="activity activity-compact type-${esc(a.type)}" id="activity-${esc(a.id)}" tabindex="-1" aria-labelledby="activity-${esc(a.id)}-title">
        <div class="activity-tile" aria-hidden="true">${icon(a.type)}<small>${esc(t(`type.${a.type}`))}</small></div>
        <div class="activity-body">
          ${activityMeta(a)}
          <h4 id="activity-${esc(a.id)}-title">${esc(L(a.title))}</h4>
          ${a.summary ? `<p class="activity-summary">${esc(L(a.summary))}</p>` : ""}
          ${where ? `<div class="where">${where}${mapAction(a, place)}</div>` : ""}
          ${flags ? `<ul class="flag-lines">${flags}</ul>` : ""}
        </div>
      </article>`;
  }

  function activityCard(a) {
    const place = DATA.places[a.place];
    const people = (a.people || []).map((id) => ({ id, ...DATA.people[id] }));
    if (!people.length && ["transport", "stay", "food", "other"].includes(a.type)) return compactCard(a, place);
    const rows = [];
    if (place) rows.push([t("activity.place"), `${esc(L(place.name))} <span class="muted">· ${esc(region(place.region))}</span>`]);
    else if (a.route) rows.push([t("activity.route"), esc(L(a.route))]);
    for (const p of people) rows.push([t("activity.host"), esc(L(p.name))]);
    if (a.wine) rows.push([t("activity.wine"), esc(L(a.wine))]);
    if (a.food) rows.push([t("activity.food"), esc(L(a.food))]);

    const flags = flagLines(a);
    if (a.seasonal) flags.unshift(`<li class="flag-line flag-line-seasonal"><strong>${esc(t("activity.seasonal"))}:</strong> ${esc(L(a.seasonal))}</li>`);

    const actions = [seeWine(a)];
    for (const p of people) {
      actions.push(`<button type="button" class="action" data-person="${esc(p.id)}">${icon("person")}${esc(t("action.person"))}${people.length > 1 ? ` · ${esc(L(p.name))}` : ""}</button>`);
    }
    // Excursions with sight cards keep their links on the cards themselves.
    if (place && !a.sights?.length) {
      actions.push(`<button type="button" class="action" data-place="${esc(a.place)}">${icon("pin")}${esc(t("action.place"))}</button>`);
      actions.push(mapAction(a, place));
    }

    return `
      <article class="activity type-${esc(a.type)}" id="activity-${esc(a.id)}" tabindex="-1" aria-labelledby="activity-${esc(a.id)}-title">
        ${typeTile(a)}
        <div class="activity-body">
          ${activityMeta(a)}
          <h4 id="activity-${esc(a.id)}-title">${esc(L(a.title))}</h4>
          ${a.summary ? `<p class="activity-summary">${esc(L(a.summary))}</p>` : ""}
          ${rows.length ? `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>` : ""}
          ${flags.length ? `<ul class="flag-lines">${flags.join("")}</ul>` : ""}
          ${a.seasonal ? seasonalFigure(people.find((p) => p.seasonalPhoto), "seasonal-figure-route") : ""}
          ${sightGrid(a)}
          ${actions.join("") ? `<div class="actions">${actions.join("")}</div>` : ""}
        </div>
      </article>`;
  }

  const question = (id) => (tour.openQuestions || []).find((q) => q.id === id);
  // The detailed route opens as a calm overview; readers expand only the days
  // they want to inspect. Language changes preserve their current choices.
  const OPEN_BY_DEFAULT = [];

  function renderDays(openDays) {
    return tour.days
      .map((day) => {
        const open = openDays.includes(day.n);
        const review = day.review ? question(day.review) : null;
        const subtitle = L(day.route) !== L(day.title) ? L(day.route) : L(day.note);
        return `
          <section class="day${open ? " is-open" : ""}" id="day-${day.n}">
            <h3 class="day-heading">
              <button type="button" class="day-toggle" aria-expanded="${open}" aria-controls="day-${day.n}-body">
                <span class="day-num">${esc(t("day.label", { n: day.n }))}</span>
                <span class="day-main">
                  <span class="day-title">${esc(L(day.title))}</span>
                  ${subtitle ? `<span class="day-meta">${esc(subtitle)}</span>` : ""}
                </span>
                <span class="day-chevron" aria-hidden="true"></span>
              </button>
            </h3>
            <div class="day-body" id="day-${day.n}-body"${open ? "" : " hidden"}>
              ${review ? `<p class="review-note"><strong>${esc(L(review.title))}</strong> — ${esc(L(review.text))}</p>` : ""}
              <div class="day-timeline">
                ${day.activities.map((a) => activityCard({ ...a, day: day.n })).join("")}
              </div>
            </div>
          </section>`;
      })
      .join("");
  }

  function setDayOpen(n, open) {
    const section = $(`#day-${n}`);
    if (!section) return;
    section.classList.toggle("is-open", open);
    $(".day-toggle", section).setAttribute("aria-expanded", String(open));
    $(".day-body", section).hidden = !open;
  }
  const openDayNumbers = () => tour.days.filter((d) => $(`#day-${d.n}`)?.classList.contains("is-open")).map((d) => d.n);
  const allOpen = () => openDayNumbers().length === tour.days.length;
  const syncToggleAll = () => {
    $("#toggleAll").textContent = t(allOpen() ? "route.collapseAll" : "route.expandAll");
  };

  function markActive(id) {
    $$(".activity.is-active").forEach((el) => el.classList.remove("is-active"));
    activeId = id;
    if (id) $(`#activity-${CSS.escape(id)}`)?.classList.add("is-active");
  }

  function selectActivity(id, { scroll = true } = {}) {
    const a = byId.get(id);
    if (!a) return;
    setView("itinerary");
    setDayOpen(a.day, true);
    syncToggleAll();
    markActive(id);
    if (scroll) {
      const card = $(`#activity-${CSS.escape(id)}`);
      card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
      card.focus({ preventScroll: true });
    }
  }

  const PROFILE_LINK_LABELS = {
    website: "profile.website",
    instagram: "profile.instagram",
    facebook: "profile.facebook",
    wiwi: "profile.wiwi",
  };

  function profileLinks(p) {
    const links = Object.entries(p.links || {})
      .map(([kind, url]) => [kind, externalUrl(url)])
      .filter(([kind, url]) => url && PROFILE_LINK_LABELS[kind]);
    if (!links.length) return "";
    return `<nav class="profile-links" aria-label="${esc(t("profile.linksLabel"))}">${links
      .map(([kind, url]) => {
        const label = esc(t(PROFILE_LINK_LABELS[kind]));
        return kind === "wiwi"
          ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
          : `<a class="profile-link-icon" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${label}">${icon(kind)}</a>`;
      })
      .join("")}</nav>`;
  }

  function profileMedia(p) {
    const slots = ["food", "wine", "atmosphere"];
    if (p.gallery?.some((item) => item.kind === "winery" && item.src)) {
      const empty = slots.findIndex((kind) => !p.gallery.some((item) => item.kind === kind && item.src));
      if (empty !== -1) slots[empty] = "winery";
    }
    return `<div class="profile-gallery">${slots.map((kind) => {
      const item = p.gallery?.find((entry) => entry.kind === kind && entry.src);
      if (!item) return `<div class="profile-gallery-slot">${esc(t(kind === "food" ? "topic.food" : `profile.${kind}`))}</div>`;
      return `<button type="button" class="profile-gallery-photo profile-gallery-${esc(kind)}"
        data-profile-photo aria-haspopup="dialog" aria-label="${esc(t("profile.zoom", { photo: L(item.alt) }))}">
        <img src="${esc(item.src)}" alt="${esc(L(item.alt))}" />
        ${icon("zoom")}
      </button>`;
    }).join("")}</div>`;
  }

  // Profiles carry only founder-approved public references. Without them, nothing is rendered.
  function profileUvamo(p) {
    const wines = (p.uvamo?.wines || []).filter((wine) => UVAMO_WINE.test(wine.url));
    const set = p.uvamo?.set && UVAMO_SET.test(p.uvamo.set) ? p.uvamo.set : null;
    if (!wines.length && !set) return "";
    return `<section class="profile-uvamo" aria-label="${esc(t("profile.uvamoTitle"))}">
      <h4 class="detail-sub">${esc(t("profile.uvamoTitle"))}</h4>
      ${wines.length ? `<div class="profile-uvamo-grid">${wines.map((wine) => `<article class="profile-uvamo-wine">
        ${wine.image ? `<img src="${esc(wine.image)}" alt="${esc(L(wine.imageAlt || wine.name))}" loading="lazy" />` : ""}
        <div class="profile-uvamo-copy">
          <h5>${esc(L(wine.name))}</h5>
          <p>${esc([L(wine.producer), wine.vintage, L(wine.type), L(wine.grapes)].filter(Boolean).join(" · "))}</p>
          ${wine.description ? `<p>${esc(L(wine.description))}</p>` : ""}
        </div>
        <a class="action action-strong action-wine profile-uvamo-action" href="${esc(wine.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(t("profile.uvamoOpen", { wine: [L(wine.name), wine.vintage].filter(Boolean).join(", ") }))}">${esc(t("profile.uvamoAction"))} <span aria-hidden="true">↗</span></a>
      </article>`).join("")}</div>` : ""}
      ${set ? `<a class="action profile-uvamo-set" href="${esc(set)}" target="_blank" rel="noopener noreferrer">${esc(t("profile.uvamoSet"))} ↗</a>` : ""}
    </section>`;
  }

  function seasonalFigure(p, className = "") {
    if (!p?.seasonalPhoto) return "";
    if (className === "seasonal-figure-route" && p.seasonalPlace) {
      const place = DATA.places[p.seasonalPlace];
      return `<div class="sights"><ul class="sight-grid" data-count="1"><li><button type="button" class="sight-card" data-place="${esc(p.seasonalPlace)}">
        <span class="sight-photo"><img src="${esc(p.seasonalPhoto)}" alt="" loading="lazy" decoding="async" /></span>
        <span class="sight-text"><span class="sight-name">${esc(L(place.name))}</span><span class="sight-line">${esc(L(place.summary))}</span></span>
      </button></li></ul></div>`;
    }
    return `<figure class="seasonal-figure ${esc(className)}">
      <img src="${esc(p.seasonalPhoto)}" alt="${esc(L(p.seasonalPhotoAlt))}" loading="lazy" />
      <figcaption>${esc(L(p.seasonalPhotoCaption))}</figcaption>
    </figure>`;
  }

  function profileLocation(p) {
    const locality = L(p.location);
    const area = region(p.region);
    if (!locality) return area;
    return locality.includes(area) ? locality : `${locality} · ${area}`;
  }

  const renderPeople = () => [...new Set(activities.flatMap((a) => a.people || []))]
    .map((id) => [id, DATA.people[id]])
    .map(([id, p]) => {
      const name = L(p.name);
      const business = L(p.business) || name;
      const host = name;
      const locality = L(p.location);
      const area = region(p.region);
      const location = !locality || locality === area
        ? `${t("profile.villagePending")} · ${area}`
        : profileLocation(p);
      return `
        <button type="button" class="profile-card" data-profile="${esc(id)}" data-person="${esc(id)}" aria-haspopup="dialog">
          <span class="profile-card-copy">
            <strong class="profile-card-title">${esc(business)}</strong>
            <span class="profile-card-name">${esc(host)}</span>
            <span class="profile-card-location">${esc(location)}</span>
            <span class="profile-card-summary">${esc(L(p.cardStory || p.story))}</span>
            <span class="profile-card-open">${esc(t("profile.open"))}</span>
          </span>
          <span class="profile-card-logo">
            ${p.logo ? `<img src="${esc(p.logo)}" alt="" />` : esc(t("profile.logoPending"))}
          </span>
        </button>`;
    })
    .join("");

  const renderStops = () => mappedPlaces
    .map((id) => `<button type="button" class="stop" data-stop="${esc(id)}"><span class="stop-days">${esc(daysLabel(id))}</span>${esc(L(DATA.places[id].name))}</button>`)
    .join("");

  // Collection coverage comes from itineraries with actual mapped stops. An
  // in-development tour has no Hero layer until its route data and status change.
  const HERO_REGIONS = window.WIWI_HERO_REGIONS || [];
  const regionOfPlace = (placeId) => HERO_REGIONS.find((r) => r.places.includes(placeId))?.id
    || HERO_REGIONS.find((r) => r.id === DATA.places[placeId]?.region)?.id;
  const heroJourneys = DATA.tours.map((item) => {
    if (item.status === "in-development" || !/^#[0-9a-f]{6}$/i.test(item.mapColor || "") || !item.days?.length) return null;
    const stops = item.days.flatMap((day) => day.activities || []).map((a) => a.place)
      .filter((id) => Array.isArray(DATA.places[id]?.coord) && regionOfPlace(id));
    const places = [...new Set(stops)];
    return places.length ? { tour: item, stops, places, regions: new Set(places.map(regionOfPlace)) } : null;
  }).filter(Boolean);
  const heroJourneyById = new Map(heroJourneys.map((journey) => [journey.tour.id, journey]));
  const heroRegionOwners = (id) => heroJourneys.filter((journey) => journey.regions.has(id));
  const heroMarkers = new Map();
  for (const journey of heroJourneys) for (const placeId of journey.places) {
    const coord = DATA.places[placeId].coord;
    const key = coord.map((n) => n.toFixed(5)).join(",");
    if (!heroMarkers.has(key)) heroMarkers.set(key, { coord, members: [] });
    heroMarkers.get(key).members.push({ journeyId: journey.tour.id, placeId });
  }
  let heroSelectedJourney = null;
  let heroPointer = null;
  let heroFocus = null;
  let heroChoiceOpener = null;
  const renderHeroRegions = () => HERO_REGIONS.filter((r) => heroRegionOwners(r.id).length)
    .map((r) => {
      const owners = heroRegionOwners(r.id);
      return `<path data-region="${esc(r.id)}" data-hero-journeys="${esc(owners.map((j) => j.tour.id).join(","))}" class="${owners.length === 1 ? "is-covered" : "is-shared"}" style="--journey-color:${owners[0].tour.mapColor}" d="${r.d}" role="button" tabindex="0" aria-label="${esc(region(r.id))} · ${esc(owners.map((j) => L(j.tour.region)).join(" / "))}"></path>`;
    }).join("");
  const heroMarkerList = [...heroMarkers.values()];
  const renderHeroPins = () => heroMarkerList.map((marker, index) => {
    const names = [...new Set(marker.members.map(({ placeId }) => L(DATA.places[placeId].name)))];
    const journeys = [...new Set(marker.members.map(({ journeyId }) => journeyId))];
    const place = DATA.places[marker.members[0].placeId];
    const x = ((marker.coord[1] - HERO_MAP.west) / (HERO_MAP.east - HERO_MAP.west)) * 100;
    const y = ((HERO_MAP.north - marker.coord[0]) / (HERO_MAP.north - HERO_MAP.south)) * 100;
    const side = place.heroLabel === "left" ? " is-left" : "";
    const shown = place.heroLabel ? " is-shown" : "";
    const namesOfJourneys = journeys.map((id) => L(heroJourneyById.get(id).tour.region)).join(" / ");
    const colors = journeys.map((id) => heroJourneyById.get(id).tour.mapColor);
    const color = colors.length === 1 ? colors[0] : `linear-gradient(90deg,${colors.map((color, i) => `${color} ${i * 100 / colors.length}% ${(i + 1) * 100 / colors.length}%`).join(",")})`;
    return `<button type="button" class="hero-pin" data-hero-marker="${index}" data-hero-place="${esc(marker.members[0].placeId)}" data-region="${esc(regionOfPlace(marker.members[0].placeId))}" data-hero-journeys="${esc(journeys.join(","))}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--journey-color:${color}" aria-label="${esc(names.join(" / "))} · ${esc(namesOfJourneys)}"><span class="pin-dot" aria-hidden="true"></span><span class="hero-pin-label${side}${shown}">${esc(names.join(" / "))}</span></button>`;
  }).join("");
  function renderHeroRoutes() {
    const frame = heroFrame.getBoundingClientRect();
    if (!frame.width || !frame.height) return;
    const points = new Map();
    $$("#heroPins .hero-pin").forEach((pin, index) => {
      const dot = pin.getBoundingClientRect();
      const xy = `${(dot.left + dot.width / 2 - frame.left).toFixed(2)},${(dot.top + dot.height / 2 - frame.top).toFixed(2)}`;
      for (const { placeId } of heroMarkerList[index].members) points.set(placeId, xy);
    });
    const segments = new Map();
    const routes = heroJourneys.map(({ tour, stops }) => {
      const route = stops.map((id) => points.get(id)).filter((point, i, list) => point !== list[i - 1]);
      for (let i = 1; i < route.length; i++) {
        const edge = [route[i - 1], route[i]].sort().join(" ");
        if (!segments.has(edge)) segments.set(edge, new Set());
        segments.get(edge).add(tour.mapColor);
      }
      return `<polyline data-hero-route="${esc(tour.id)}" stroke="${tour.mapColor}" points="${route.join(" ")}" />`;
    });
    // On identical segments the wider first stroke remains visible beside the later route.
    const shared = [...segments].filter(([, colors]) => colors.size > 1)
      .map(([edge, colors]) => `<polyline class="hero-shared-segment" stroke="${colors.values().next().value}" points="${edge}" />`);
    $("#heroRoutes").innerHTML = shared.join("") + routes.join("");
  }
  const renderHeroLegend = () => heroJourneys.map((journey) => `<button type="button" class="hero-legend-item" data-hero-journey="${esc(journey.tour.id)}" style="--journey-color:${journey.tour.mapColor}" aria-pressed="false"><span class="hero-legend-dot" aria-hidden="true"></span>${esc(L(journey.tour.region))}</button>`).join("");
  function updateHeroMap() {
    const interaction = heroPointer || heroFocus;
    const legendJourney = interaction?.legendJourney;
    const focusedJourney = interaction?.journeyId || legendJourney || heroSelectedJourney;
    const focusedRegion = interaction?.regionId;
    for (const path of $$("#heroRegions path")) {
      const owners = path.dataset.heroJourneys.split(",");
      const regionJourney = owners.length === 1 ? owners[0] : owners.find((id) => id === focusedJourney);
      const targeted = !!regionJourney && path.dataset.region === focusedRegion;
      const inLegend = !!legendJourney && owners.includes(legendJourney);
      path.classList.toggle("is-region", targeted);
      path.classList.toggle("is-journey", inLegend);
      if (targeted || inLegend) path.style.setProperty("--journey-color", heroJourneyById.get(inLegend ? legendJourney : regionJourney).tour.mapColor);
    }
    for (const pin of $$("#heroPins .hero-pin")) {
      const owners = pin.dataset.heroJourneys.split(",");
      const inRegion = pin.dataset.region === focusedRegion;
      const inLegend = !!legendJourney && owners.includes(legendJourney);
      pin.classList.toggle("is-region", inRegion);
      pin.classList.toggle("is-journey", inLegend);
      pin.classList.toggle("is-softened", !!legendJourney && !inLegend);
      const activeColor = (inLegend || inRegion) && owners.length > 1 && owners.includes(focusedJourney) ? heroJourneyById.get(focusedJourney).tour.mapColor : "";
      pin.style.setProperty("--active-journey-color", activeColor);
    }
    for (const item of $$("#heroLegend .hero-legend-item")) item.setAttribute("aria-pressed", String(item.dataset.heroJourney === heroSelectedJourney));
    const label = $("#heroRegionLabel");
    const regionData = HERO_REGIONS.find((r) => r.id === focusedRegion);
    label.hidden = !regionData;
    if (regionData) {
      label.textContent = region(focusedRegion);
      label.style.left = `${regionData.label[0]}%`;
      label.style.top = `${regionData.label[1]}%`;
    }
  }
  function heroInteraction(target) {
    const legend = target?.closest?.("[data-hero-journey]");
    if (legend) return { legendJourney: legend.dataset.heroJourney };
    const el = target?.closest?.("[data-region]");
    if (!el) return null;
    const owners = el.dataset.heroJourneys.split(",");
    return { regionId: el.dataset.region, journeyId: owners.length === 1 ? owners[0] : null };
  }
  function showHeroChoices(members, opener) {
    const unique = [...new Map(members.map((member) => [member.journeyId, member])).values()];
    const panel = $("#heroJourneyChoices");
    heroChoiceOpener = opener;
    panel.innerHTML = `<span>${esc(t("map.chooseJourney"))}</span>${unique.map(({ journeyId, placeId }) => `<button type="button" data-hero-choice="${esc(journeyId)}" data-choice-place="${esc(placeId || "")}">${esc(L(heroJourneyById.get(journeyId).tour.region))} · ${esc(t("tours.open"))}</button>`).join("")}`;
    panel.hidden = false;
    panel.querySelector("button")?.focus();
  }
  const heroFrame = $(".hero-map-frame");
  new ResizeObserver(renderHeroRoutes).observe(heroFrame);
  heroFrame.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    heroPointer = heroInteraction(event.target);
    updateHeroMap();
  });
  heroFrame.addEventListener("pointerout", (event) => {
    if (event.pointerType === "touch") return;
    heroPointer = heroFrame.contains(event.relatedTarget) ? heroInteraction(event.relatedTarget) : null;
    updateHeroMap();
  });
  heroFrame.addEventListener("focusin", (event) => {
    heroFocus = event.target.matches(":focus-visible") ? heroInteraction(event.target) : null;
    if (heroFocus) heroPointer = null;
    updateHeroMap();
  });
  heroFrame.addEventListener("focusout", () => { heroFocus = null; updateHeroMap(); });
  document.addEventListener("pointerdown", (event) => {
    if (!heroFrame.contains(event.target)) {
      $("#heroJourneyChoices").hidden = true;
      heroSelectedJourney = heroPointer = heroFocus = null;
      updateHeroMap();
    }
  });
  // Hero illustration: assets/hero-map.svg is drawn for these bounds (plain lon/lat scaling).
  const HERO_MAP = { west: 39.6, east: 47.0, south: 40.9, north: 44.1 };
  function renderHeroMap() {
    $("#heroRegions").innerHTML = renderHeroRegions();
    $("#heroPins").innerHTML = renderHeroPins();
    $("#heroLegend").setAttribute("aria-label", t("map.legend"));
    $("#heroLegend").innerHTML = renderHeroLegend();
    $("#heroJourneyChoices").hidden = true;
    heroSelectedJourney = heroPointer = heroFocus = null;
    renderHeroRoutes();
    updateHeroMap();
  }

  // Optional sample programme in Clavelo: only a published public share link is shown.
  const CLAVELO_SHARE = /^https:\/\/app\.(clavelo\.cc|backpackerapp\.cc)\/(\?share=|#share=)[A-Za-z0-9._~%-]+$/;
  const renderClaveloPreview = () => {
    const url = tour.clavelo?.url;
    if (!url || !CLAVELO_SHARE.test(url)) return "";
    return `
      <div class="clavelo-preview">
        <div>
          <p>${esc(t("clavelo.text"))}</p>
        </div>
        <a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${esc(t("clavelo.cta"))}</a>
      </div>`;
  };

  // Renders the route of a tour. `keep` restores open days, selection and map after a language switch.
  function loadTour(id, keep = null) {
    tour = routable.find((x) => x.id === id) || routable[0];
    activities = tour.days.flatMap((day) => day.activities.map((a) => ({ ...a, day: day.n })));
    byId = new Map(activities.map((a) => [a.id, a]));
    mappedPlaces = [];
    for (const a of activities) {
      const place = DATA.places[a.place];
      if (place && place.coord && !mappedPlaces.includes(a.place)) mappedPlaces.push(a.place);
    }

    $("#route-title").textContent = L(tour.title);
    const coverPlace = DATA.places[tour.coverPlace];
    const coverImage = $(".route-cover img");
    const coverSrc = coverPlace?.photo || "./assets/hosts/chkhavalley-table.jpg";
    if (coverImage.getAttribute("src") !== coverSrc) coverImage.src = coverSrc;
    $("#route-summary").textContent = tour.showSummary ? L(tour.summary) : "";
    $("#route-summary").hidden = !tour.showSummary;
    $("#claveloPreview").innerHTML = renderClaveloPreview();
    $("#days").innerHTML = renderDays(keep ? keep.openDays : OPEN_BY_DEFAULT);
    syncToggleAll();
    $("#people").innerHTML = renderPeople();
    $(".people").hidden = !$("#people").children.length;
    $("#stops").innerHTML = renderStops();
    renderHeroMap();
    markActive(keep && byId.has(keep.activeId) ? keep.activeId : null);
    renderMarkers();
    if (keep && keep.mapView && map) {
      fitted = true;
      map.setView(keep.mapView.center, keep.mapView.zoom, { animate: false });
      if (keep.pin) highlightPin(keep.pin);
      if (keep.popup) markers.get(keep.popup)?.openPopup();
    } else {
      fitted = false;
      ensureMapSized();
    }
  }

  // ---------- language switch, keeping the reader's place ----------
  function captureContext() {
    // What the reader is looking at: the selected card if it is on screen,
    // otherwise the innermost block across the middle of the viewport.
    // Translations differ in length, so the page is re-aligned on that block.
    const visible = (r) => r.bottom > 0 && r.top < innerHeight;
    let anchor = null;
    const active = activeId && $(`#activity-${CSS.escape(activeId)}`);
    if (active && visible(active.getBoundingClientRect())) {
      anchor = { id: active.id, top: active.getBoundingClientRect().top };
    } else {
      const middle = innerHeight / 2;
      for (const el of $$(".activity[id], .day[id], .tour[id], .question-group[id], main > section[id]")) {
        const r = el.getBoundingClientRect();
        if (r.top <= middle && r.bottom > middle && (!anchor || r.top >= anchor.top)) anchor = { id: el.id, top: r.top };
      }
    }
    return {
      openDays: openDayNumbers(),
      activeId,
      view: grid.dataset.view,
      pin: [...markers].find(([, m]) => m.getElement()?.classList.contains("is-active"))?.[0] || null,
      popup: [...markers].find(([, m]) => m.isPopupOpen())?.[0] || null,
      mapView: map && fitted ? { center: map.getCenter(), zoom: map.getZoom() } : null,
      anchor,
      scrollY: window.scrollY,
    };
  }

  function setLanguage(code) {
    if (!isLang(code) || code === lang) return;
    const keep = captureContext();
    lang = code;
    if ($("#enquiry-dialog").open) freshEnquiryId();
    history.replaceState(null, "", urlWith({ lang: code, tour: page === "tour" ? tour.id : null }));
    renderChrome();
    loadTour(tour.id, keep);
    setView(keep.view);
    const realign = () => {
      const anchor = keep.anchor && document.getElementById(keep.anchor.id);
      const y = anchor ? anchor.getBoundingClientRect().top + window.scrollY - keep.anchor.top : keep.scrollY;
      jumpTo(y);
      return window.scrollY;
    };
    realign();
    // Georgian fonts load on first use and re-flow the page (the browser's own
    // scroll anchoring then shifts scrollY): align again once they are in,
    // unless the reader has started scrolling in the meantime.
    let readerMoved = false;
    const moved = () => { readerMoved = true; };
    const inputs = ["wheel", "touchmove", "keydown"];
    inputs.forEach((type) => addEventListener(type, moved, { once: true, passive: true }));
    const sample = "ქართული";
    const fonts = lang === "ka"
      ? Promise.all(['16px "Noto Sans Georgian"', '600 16px "Noto Sans Georgian"'].map((f) => document.fonts.load(f, sample)))
      : Promise.resolve();
    fonts.catch(() => {}).then(() => requestAnimationFrame(() => {
      inputs.forEach((type) => removeEventListener(type, moved));
      if (!readerMoved) realign();
    }));
  }

  // ---------- events (attached once; containers are re-rendered) ----------
  $("#langs").addEventListener("click", (event) => {
    const link = event.target.closest("[data-lang]");
    if (!link) return;
    event.preventDefault();
    setLanguage(link.dataset.lang);
  });

  // ---------- two pages: home (hero + tour cards) and a tour's day-by-day route ----------
  let page = "home";
  function showPage(next) {
    page = next;
    document.body.dataset.page = next;
    $(".hero").hidden = next === "tour";
    $("#journeys").hidden = next === "tour";
    $("#enquiryCollection").hidden = next === "tour";
    $("#route").hidden = next !== "tour";
    $(".skip").setAttribute("href", next === "tour" ? "#route" : "#journeys");
    renderChrome(); // language links carry the tour only on a tour page
    if (next === "tour") ensureMapSized();
  }
  function openTour(id, { push = true } = {}) {
    if (!routable.some((x) => x.id === id)) return;
    if (!tour || tour.id !== id) loadTour(id);
    if (push) history.pushState(null, "", urlWith({ tour: id }));
    showPage("tour");
    jumpTo(0);
  }
  // "All journeys" and the nav link return to the tour cards (the logos are plain links).
  function goHome({ push = true } = {}) {
    if (push) history.pushState(null, "", urlWith({ tour: null }));
    showPage("home");
    jumpTo($("#journeys").getBoundingClientRect().top + window.scrollY - ($(".topbar")?.offsetHeight || 0));
  }
  document.addEventListener("click", (event) => {
    const open = event.target.closest("a[data-tour]");
    const home = event.target.closest("a[data-home]");
    if (!open && !home) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return; // new tab / window
    event.preventDefault();
    try {
      if (open) openTour(open.dataset.tour);
      else goHome();
    } catch (error) {
      // Never leave a link dead: fall back to an ordinary page load.
      console.error(error);
      location.href = (open || home).href;
    }
  });
  // A Hero stop retains its original route navigation, now bound to its own journey.
  function openHeroPlace(journeyId, placeId) {
    const journey = heroJourneyById.get(journeyId);
    if (!journey) return;
    openTour(journeyId);
    if (!placeId) return;
    const first = activitiesAt(placeId)[0];
    if (!first) return;
    selectActivity(first.id);
    if (map && !narrow.matches) {
      map.setView(DATA.places[placeId].coord, 10, { animate: false });
      highlightPin(placeId);
      markers.get(placeId)?.openPopup();
    }
  }
  $("#heroPins").addEventListener("click", (event) => {
    const pin = event.target.closest("[data-hero-place]");
    if (!pin) return;
    const members = heroMarkerList[Number(pin.dataset.heroMarker)]?.members || [];
    if (new Set(members.map((member) => member.journeyId)).size > 1) {
      if (event.pointerType === "touch") heroPointer = heroInteraction(pin);
      showHeroChoices(members, pin);
      updateHeroMap();
    }
    else if (members[0]) openHeroPlace(members[0].journeyId, members[0].placeId);
  });
  heroFrame.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-hero-choice]");
    if (choice) return openHeroPlace(choice.dataset.heroChoice, choice.dataset.choicePlace || null);
    const legend = event.target.closest("[data-hero-journey]");
    if (legend) {
      heroSelectedJourney = heroSelectedJourney === legend.dataset.heroJourney ? null : legend.dataset.heroJourney;
      if (event.pointerType === "touch") heroPointer = heroSelectedJourney ? heroInteraction(legend) : null;
      if (!heroSelectedJourney) heroPointer = heroFocus = null;
      $("#heroJourneyChoices").hidden = true;
      updateHeroMap();
      return;
    }
    const regionPath = event.target.closest("#heroRegions [data-region]");
    if (regionPath) {
      if (event.pointerType === "touch") heroPointer = heroInteraction(regionPath);
      showHeroChoices(heroRegionOwners(regionPath.dataset.region).map((journey) => ({ journeyId: journey.tour.id })), regionPath);
      updateHeroMap();
    }
  });
  heroFrame.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!$("#heroJourneyChoices").hidden) {
        $("#heroJourneyChoices").hidden = true;
        heroChoiceOpener?.focus();
      }
      heroSelectedJourney = heroPointer = heroFocus = null;
      updateHeroMap();
      return;
    }
    if (!["Enter", " "].includes(event.key)) return;
    const regionPath = event.target.closest("#heroRegions [data-region]");
    if (!regionPath) return;
    event.preventDefault();
    showHeroChoices(heroRegionOwners(regionPath.dataset.region).map((journey) => ({ journeyId: journey.tour.id })), regionPath);
  });
  addEventListener("popstate", () => {
    const id = new URLSearchParams(location.search).get("tour");
    if (routable.some((x) => x.id === id)) openTour(id, { push: false });
    else goHome({ push: false });
  });

  $("#days").addEventListener("click", (event) => {
    const toggle = event.target.closest(".day-toggle");
    if (toggle) {
      const n = Number(toggle.closest(".day").id.slice(4));
      setDayOpen(n, toggle.getAttribute("aria-expanded") !== "true");
      syncToggleAll();
      return;
    }
    const wine = event.target.closest("[data-wine]");
    if (wine) return openWine(wine.dataset.wine, wine);
    const person = event.target.closest("[data-person]");
    if (person) return openPerson(person.dataset.person, person);
    const place = event.target.closest("[data-place]");
    if (place) return openPlace(place.dataset.place, place);
    const mapBtn = event.target.closest("[data-map]");
    if (mapBtn) return showOnMap(byId.get(mapBtn.dataset.map).place, mapBtn.dataset.map);
  });

  $("#toggleAll").addEventListener("click", () => {
    const open = !allOpen();
    for (const d of tour.days) setDayOpen(d.n, open);
    syncToggleAll();
  });

  $("#people").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-person]");
    if (btn) openPerson(btn.dataset.person, btn);
  });

  // ---------- dialog ----------
  const dialog = $("#detail");
  const photoDialog = $("#profile-photo-view");
  let returnFocus = null;
  let photoReturn = null;
  function closeDetail() {
    const opener = returnFocus;
    returnFocus = null;
    dialog.close();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }
  $("#detail-close").addEventListener("click", closeDetail);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDetail();
  });
  $("#profile-photo-close").addEventListener("click", () => photoDialog.close());
  photoDialog.addEventListener("click", (event) => {
    if (event.target === photoDialog) photoDialog.close();
  });
  photoDialog.addEventListener("close", () => {
    if (dialog.open && photoReturn) {
      photoReturn.button.focus({ preventScroll: true });
      dialog.scrollTop = photoReturn.scrollTop;
    }
    photoReturn = null;
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDetail();
    const photo = event.target.closest("[data-profile-photo]");
    if (photo) {
      const thumbnail = $("img", photo);
      const image = $("#profile-photo-image");
      image.src = thumbnail.src;
      image.alt = thumbnail.alt;
      $("#profile-photo-caption").textContent = thumbnail.alt;
      photoReturn = { button: photo, scrollTop: dialog.scrollTop };
      photoDialog.showModal();
      $("#profile-photo-close").focus();
      return;
    }
    // Leaving the dialog for the itinerary or map: focus goes there, not back to the opener.
    const go = event.target.closest("[data-go]");
    if (go) {
      returnFocus = null;
      closeDetail();
      selectActivity(go.dataset.go);
    }
    const mapBtn = event.target.closest("[data-map-place]");
    if (mapBtn) {
      returnFocus = null;
      closeDetail();
      showOnMap(mapBtn.dataset.mapPlace);
      $("#fullRoute").focus({ preventScroll: true });
    }
    const placeBtn = event.target.closest("[data-place]");
    if (placeBtn) openPlace(placeBtn.dataset.place, returnFocus);
    const personBtn = event.target.closest("[data-person]");
    if (personBtn) openPerson(personBtn.dataset.person, returnFocus);
  });

  function showDialog(kicker, title, html, opener, { website, identity = "", logo = "" } = {}) {
    const kickerSlot = $("#detail-kicker");
    kickerSlot.textContent = kicker;
    kickerSlot.hidden = !kicker;
    const titleSlot = $("#detail-title");
    titleSlot.textContent = title;
    if (website) {
      const link = document.createElement("a");
      link.href = website;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = title;
      titleSlot.replaceChildren(link);
    }
    const identitySlot = $("#detail-identity");
    identitySlot.innerHTML = identity;
    identitySlot.hidden = !identity;
    const logoSlot = $("#detail-logo");
    logoSlot.innerHTML = logo;
    logoSlot.hidden = !logo;
    $("#detail-body").innerHTML = html;
    if (opener) returnFocus = opener;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    $("#detail-close").focus({ preventScroll: true });
  }

  const activityLinks = (list) =>
    `<ul class="detail-list">${list
      .map((a) => `<li><button type="button" class="link-btn" data-go="${esc(a.id)}">${esc(t("day.label", { n: a.day }))} · ${a.time ? `${esc(timeText(a))} · ` : ""}${esc(L(a.title))}</button></li>`)
      .join("")}</ul>`;

  function openPerson(id, opener) {
    const p = DATA.people[id];
    if (!p) return;
    const appears = activitiesWith(id);
    const placeIds = [...new Set(appears.map((a) => a.place).filter(Boolean))];
    const name = L(p.name);
    const business = L(p.business) || name;
    const identity = `
      ${name !== business ? `<p class="profile-host">${esc(name)}</p>` : ""}
      <p class="profile-location">${esc(profileLocation(p))}</p>`;
    const logo = p.logo
      ? `<img src="${esc(p.logo)}" alt="${esc(t("profile.logoAlt", { winery: business }))}" />`
      : "";
    showDialog(
      "",
      business,
      `
      ${p.photo ? `<img class="profile-portrait" src="${esc(p.photo)}" alt="${esc(name)}" />` : `<p class="profile-portrait-slot">${esc(t("profile.portraitPending"))}</p>`}
      ${p.story ? L(p.story).split(/\n\s*\n/).map((paragraph) => `<p class="detail-text profile-story">${esc(paragraph)}</p>`).join("") : ""}
      ${seasonalFigure(p)}
      ${p.wines ? `<p class="profile-wines"><strong>${esc(t("profile.wines"))}</strong> ${esc(L(p.wines))}</p>` : ""}
      ${profileUvamo(p)}
      ${profileMedia(p)}
      ${appears.length ? `<h4 class="detail-sub">${esc(t("person.appears"))}</h4>${activityLinks(appears)}` : ""}
      ${placeIds.length ? `<div class="actions">${placeIds.map((pid) => {
        const place = DATA.places[pid];
        const placeLink = `<button type="button" class="action" data-place="${esc(pid)}">${icon("pin")}${esc(t("action.place"))}</button>`;
        const mapLink = place.coord ? `<button type="button" class="action" data-map-place="${esc(pid)}">${icon("map")}${esc(t("action.map"))}</button>` : "";
        return placeLink + mapLink;
      }).join("")}</div>` : ""}
      ${profileLinks(p)}
      `,
      opener,
      { website: externalUrl(p.links?.website), identity, logo },
    );
  }

  function openPlace(id, opener) {
    const p = DATA.places[id];
    if (!p) return;
    const here = activitiesAt(id);
    const name = L(p.name);
    const mapPlace = p.mapPlace || id;
    showDialog(
      `${t("place.kicker")} · ${region(p.region)}`,
      name,
      `
      ${p.photo ? `<figure class="detail-photo detail-photo-place"><img src="${esc(p.photo)}" alt="${esc(name)}" />
        ${p.photoCredit ? `<figcaption class="photo-credit">${esc(t("place.photo"))}: <a href="${esc(p.photoCredit.source)}" target="_blank" rel="noopener noreferrer">${esc(p.photoCredit.author)}</a> · <a href="${esc(p.photoCredit.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.photoCredit.license)}</a> · Wikimedia Commons · ${esc(t(p.photoCredit.cropped ? "place.photoCropped" : "place.photoResized"))}</figcaption>` : ""}
      </figure>` : ""}
      ${p.status && !p.sight ? `<div class="detail-row">${statusChip(p.status)}</div>` : ""}
      <p class="detail-text">${esc(L(p.description))}</p>
      <dl class="facts detail-facts">
        <div><dt>${esc(t("place.region"))}</dt><dd>${esc(region(p.region))}</dd></div>
        <div><dt>${esc(t("place.location"))}</dt><dd>${esc(L(p.locationLabel))}${p.coord ? ` <span class="approx-tag">≈ ${esc(t("map.approxShort"))}</span>` : ""}</dd></div>
      </dl>
      ${p.coord ? `<div class="actions"><button type="button" class="action action-strong" data-map-place="${esc(mapPlace)}">${icon("map")}${esc(t("action.map"))}</button></div>` : `<p class="detail-note">${esc(t("place.noCoord"))}</p>`}
      ${here.length ? `<h4 class="detail-sub">${esc(t("place.activities"))}</h4>${activityLinks(here)}` : ""}
      `,
      opener,
    );
  }

  function openWine(activityId, opener) {
    const a = byId.get(activityId);
    if (!a || !hasWineOverview(a)) return;
    const place = DATA.places[a.place];
    const host = activityWineHost(a);
    const collection = host ? profileUvamo(host) : "";
    if (collection) {
      showDialog(t("wine.kicker"), L(host.business || place?.name || a.wine), collection, opener);
      return;
    }
    const people = (a.people || []).map((id) => ({ id, ...DATA.people[id] }));
    const links = uvamoLinks(a);
    const facts = [];
    if (place) facts.push([t("wine.winery"), esc(L(place.name))]);
    if (people.length) facts.push([t("activity.host"), people.map((p) => esc(L(p.name))).join(", ")]);
    if (place) facts.push([t("place.region"), esc(region(place.region))]);
    if (a.food) facts.push([t("activity.food"), esc(L(a.food))]);
    showDialog(
      `${t("wine.kicker")} · UVAMO!`,
      L(a.wine),
      `
      <dl class="facts detail-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <h4 class="detail-sub">${esc(t("wine.when"))}</h4>
      ${activityLinks([a])}
      <div class="actions">
        ${links.wine ? `<a class="action action-strong action-wine" href="${esc(links.wine)}" target="_blank" rel="noopener">${icon("wine")}${esc(t("action.wine"))}</a>` : ""}
        ${links.set ? `<a class="action action-wine" href="${esc(links.set)}" target="_blank" rel="noopener">${icon("wine")}${esc(t("action.set"))}</a>` : ""}
        ${people.map((p) => `<button type="button" class="action" data-person="${esc(p.id)}">${icon("person")}${esc(t("action.person"))}</button>`).join("")}
        ${place ? `<button type="button" class="action" data-place="${esc(a.place)}">${icon("pin")}${esc(t("action.place"))}</button>` : ""}
      </div>
      `,
      opener,
    );
  }

  // ---------- view switch (mobile) ----------
  const narrow = matchMedia("(max-width: 999px)");
  const grid = $(".route-grid");
  function setView(view) {
    if (!narrow.matches) view = "itinerary";
    grid.dataset.view = view;
    for (const tab of $$(".view-switch [data-view]")) {
      tab.setAttribute("aria-selected", String(tab.dataset.view === view));
    }
    if (view === "map") ensureMapSized();
  }
  $(".view-switch").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-view]");
    if (tab) setView(tab.dataset.view);
  });
  narrow.addEventListener("change", () => {
    setView("itinerary");
    ensureMapSized();
  });

  // ---------- map ----------
  function showNotice(key) {
    noticeKey = key;
    notice.textContent = t(key);
    notice.hidden = false;
  }

  // Leaflet cannot measure a hidden container (the phone layout hides the map
  // until the Map tab is chosen), so size and fit it the first time it is visible.
  function ensureMapSized() {
    if (!map || !$("#map").offsetWidth) return false;
    map.invalidateSize({ animate: false });
    if (!fitted) fullRoute({ animate: false }); // first fit is instant, so a following flyTo/setView wins
    return true;
  }

  function popupFor(placeId) {
    const p = DATA.places[placeId];
    const el = document.createElement("div");
    el.className = "popup";
    el.innerHTML = `
      <strong>${esc(L(p.name))}</strong>
      <span class="popup-approx">≈ ${esc(t("map.approxShort"))} · ${esc(L(p.locationLabel))}</span>
      <ul>${activitiesAt(placeId)
        .map((a) => `<li><button type="button" data-go="${esc(a.id)}">${esc(t("day.label", { n: a.day }))} · ${esc(L(a.title))}</button></li>`)
        .join("")}</ul>`;
    el.addEventListener("click", (event) => {
      const go = event.target.closest("[data-go]");
      if (go) selectActivity(go.dataset.go);
    });
    return el;
  }

  // Route stops stay above the smaller sight dots that cluster around them.
  const secondarySight = (placeId) => DATA.places[placeId]?.sight && !mappedPlaces.includes(placeId);
  const baseZ = (placeId) => (secondarySight(placeId) ? -500 : 0);
  function highlightPin(placeId) {
    for (const [id, marker] of markers) {
      marker.getElement()?.classList.toggle("is-active", id === placeId);
      marker.setZIndexOffset(id === placeId ? 1000 : baseZ(id));
    }
  }

  // Nearby stops can overlap at overview zoom:
  // a tap on a crowded pin also zooms in so its neighbours can be reached.
  function zoomIfCrowded(placeId) {
    const here = map.latLngToContainerPoint(DATA.places[placeId].coord);
    const crowded = [...markers.keys()].some(
      (id) => id !== placeId && map.latLngToContainerPoint(DATA.places[id].coord).distanceTo(here) < 32,
    );
    if (crowded && map.getZoom() < 10) {
      map.flyTo(DATA.places[placeId].coord, Math.min(map.getZoom() + 2, 10), { duration: prefersReducedMotion() ? 0 : 0.5 });
    }
  }

  // The activity a pin leads to: the selected one if it is at this place, else the first one there.
  const activityForPin = (placeId) =>
    activeId && byId.get(activeId)?.place === placeId ? activeId : activitiesAt(placeId)[0]?.id;

  function onPin(placeId) {
    highlightPin(placeId);
    zoomIfCrowded(placeId);
    const target = activityForPin(placeId);
    // On narrow screens the map is its own view: stay on the map and let the
    // popup offer the activity; on wide screens the card is beside the map.
    if (target && !narrow.matches) selectActivity(target);
  }

  function showOnMap(placeId, activity) {
    if (activity) {
      setDayOpen(byId.get(activity).day, true);
      markActive(activity);
    }
    setView("map");
    if (narrow.matches) $("#map-pane").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    if (!ensureMapSized()) return;
    // Sights inside a city sit close together, so they need a closer view than a route stop.
    map.flyTo(DATA.places[placeId].coord, DATA.places[placeId].sight ? 14 : 10, { duration: prefersReducedMotion() ? 0 : 0.6 });
    highlightPin(placeId);
    markers.get(placeId)?.openPopup();
  }

  function fullRoute({ animate = true } = {}) {
    if (!map || !$("#map").offsetWidth || !mappedPlaces.length) return;
    fitted = true;
    map.closePopup();
    highlightPin(null);
    map.fitBounds(L_.latLngBounds(mappedPlaces.map((id) => DATA.places[id].coord)), { padding: [28, 28], maxZoom: 9, animate });
  }
  $("#fullRoute").addEventListener("click", () => {
    fullRoute();
    markActive(null);
  });

  // Stop chips: work with or without the map library.
  $("#stops").addEventListener("click", (event) => {
    const stop = event.target.closest("[data-stop]");
    if (!stop) return;
    if (map) showOnMap(stop.dataset.stop);
    else selectActivity(activitiesAt(stop.dataset.stop)[0].id);
  });

  function addZoomControl() {
    zoomControl = L_.control.zoom({ zoomInTitle: t("map.zoomIn"), zoomOutTitle: t("map.zoomOut") }).addTo(map);
  }

  function createMap() {
    if (!L_) {
      showNotice("map.noMap");
      $("#map").classList.add("is-unavailable");
      return;
    }
    map = L_.map("map", { scrollWheelZoom: false, zoomSnap: 0.5, zoomControl: false }).setView([42.1, 43.1], 7);
    addZoomControl();
    const tiles = L_.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    let loaded = 0;
    tiles.on("tileload", () => {
      loaded += 1;
      notice.hidden = true;
      noticeKey = null;
    });
    tiles.on("tileerror", () => {
      if (!loaded) showNotice("map.noTiles");
    });
    tiles.addTo(map);
  }

  function renderMarkers() {
    if (!map) return;
    for (const marker of markers.values()) marker.remove();
    markers.clear();
    const placeIds = [...new Set([...mappedPlaces, ...activities.flatMap((a) => a.sights || [])])]
      .filter((id) => DATA.places[id]?.coord);
    for (const id of placeIds) {
      const place = DATA.places[id];
      const marker = L_.marker(place.coord, {
        title: `${L(place.name)} (${t("map.approxShort")})`,
        alt: L(place.name),
        keyboard: true,
        // Route stops carry their day numbers; sights are smaller secondary dots.
        icon: secondarySight(id)
          ? L_.divIcon({ className: "pin pin-sight", html: '<span class="pin-dot"></span>', iconSize: [16, 16], iconAnchor: [8, 8], popupAnchor: [0, -8] })
          : L_.divIcon({
            className: "pin",
            html: `<span class="pin-dot">${esc(daysLabel(id))}</span>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
            popupAnchor: [0, -14],
          }),
        zIndexOffset: baseZ(id),
      }).addTo(map);
      marker.bindPopup(() => popupFor(id), { maxWidth: 260 });
      marker.on("click", () => onPin(id));
      markers.set(id, marker);
    }
  }

  // ---------- tour enquiry ----------
  const enquiryDialog = $("#enquiry-dialog");
  const enquiryForm = $("#enquiry-form");
  const enquirySubmit = $("#enquiry-submit");
  const enquiryStatus = $("#enquiry-status");
  let enquiryOpener = null;
  let enquiryOpenerJourney = "";
  let enquiryBusy = false;
  let enquiryEnabled = false;
  let enquiryToken = "";
  let enquiryWidget = null;
  let enquirySiteKey = null;
  let enquiryOpenSequence = 0;
  let requestId = null;
  let submittedAt = null;

  function freshEnquiryId() {
    requestId = crypto.randomUUID();
    submittedAt = new Date().toISOString();
  }
  function enquiryMessage(key, error = false) {
    enquiryStatusKey = key;
    enquiryStatus.hidden = !key;
    enquiryStatus.classList.toggle("is-error", error);
    enquiryStatus.setAttribute("role", error ? "alert" : "status");
    enquiryStatus.textContent = key ? t(key) : "";
  }
  function resetEnquiryToken() {
    enquiryToken = "";
    if (enquiryWidget != null && window.turnstile) window.turnstile.reset(enquiryWidget);
  }
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      const timeout = setTimeout(() => {
        script.remove();
        reject(new Error("Verification timed out"));
      }, 8000);
      script.onload = () => { clearTimeout(timeout); resolve(); };
      script.onerror = () => { clearTimeout(timeout); reject(new Error("Verification unavailable")); };
      document.head.append(script);
    });
  }
  async function openEnquiry(journey, opener) {
    if (enquiryBusy) return;
    const sequence = ++enquiryOpenSequence;
    enquiryOpener = opener;
    enquiryOpenerJourney = journey || "";
    enquiryForm.reset();
    for (const field of enquiryForm.querySelectorAll("[aria-invalid]")) {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    }
    enquiryForm.hidden = false;
    $("#enquiry-success").hidden = true;
    if (enquiryWidget != null) window.turnstile?.remove?.(enquiryWidget);
    $("#enquiry-turnstile").replaceChildren();
    enquiryWidget = null;
    enquiryToken = "";
    enquiryEnabled = false;
    freshEnquiryId();
    enquiryForm.elements.journey.value = journey === "active" ? tour.id : journey || "";
    enquirySubmit.disabled = true;
    enquiryMessage("enquiry.loading");
    enquiryDialog.showModal();
    enquiryForm.elements.journey.focus();
    try {
      const response = await fetch("/api/enquiry", { cache: "no-store" });
      const config = response.ok ? await response.json() : null;
      if (!enquiryDialog.open || sequence !== enquiryOpenSequence) return;
      if (!config?.enabled || !config.siteKey) {
        enquiryMessage("enquiry.unavailable", true);
        return;
      }
      enquirySiteKey = config.siteKey;
      enquiryMessage("enquiry.verificationLoading");
      await loadTurnstile();
      if (!enquiryDialog.open || sequence !== enquiryOpenSequence) return;
      enquiryWidget = window.turnstile.render("#enquiry-turnstile", {
        sitekey: enquirySiteKey,
        action: "wiwi_enquiry",
        callback: (token) => {
          if (sequence !== enquiryOpenSequence) return;
          enquiryToken = token;
          if (["enquiry.verificationLoading", "enquiry.verificationRequired", "enquiry.verificationError"].includes(enquiryStatusKey)) enquiryMessage(null);
        },
        "expired-callback": () => { if (sequence === enquiryOpenSequence) { enquiryToken = ""; enquiryMessage("enquiry.verificationRequired", true); } },
        "error-callback": () => { if (sequence === enquiryOpenSequence) { enquiryToken = ""; enquiryMessage("enquiry.verificationError", true); } },
      });
      enquiryEnabled = true;
      enquirySubmit.disabled = false;
      enquiryMessage(null);
    } catch {
      if (enquiryDialog.open && sequence === enquiryOpenSequence) enquiryMessage("enquiry.unavailable", true);
    }
  }

  document.addEventListener("click", (event) => {
    const opener = event.target.closest("[data-enquiry-open]");
    if (opener) openEnquiry(opener.dataset.enquiryJourney, opener);
  });
  $("#enquiry-close").addEventListener("click", () => enquiryDialog.close());
  $("#enquiry-done").addEventListener("click", () => enquiryDialog.close());
  enquiryDialog.addEventListener("click", (event) => {
    if (event.target === enquiryDialog && !enquiryBusy) enquiryDialog.close();
  });
  enquiryDialog.addEventListener("cancel", (event) => {
    if (enquiryBusy) event.preventDefault();
  });
  enquiryDialog.addEventListener("close", () => {
    enquiryOpenSequence += 1;
    const fallback = enquiryOpenerJourney && $(`[data-enquiry-journey="${enquiryOpenerJourney}"]`);
    const target = enquiryOpener?.isConnected ? enquiryOpener : fallback;
    if (target && !target.closest("[hidden]")) target.focus({ preventScroll: true });
    enquiryOpener = null;
  });
  enquiryForm.addEventListener("input", (event) => {
    event.target.removeAttribute("aria-invalid");
    event.target.removeAttribute("aria-describedby");
    freshEnquiryId();
    if (enquiryEnabled && enquiryStatus.classList.contains("is-error")) enquiryMessage(null);
  });
  enquiryForm.addEventListener("change", () => freshEnquiryId());
  enquiryForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (enquiryBusy || !enquiryEnabled) return;
    const fields = enquiryForm.elements;
    const invalid = ["journey", "name", "email", "guests"].find((name) => !fields[name].checkValidity());
    if (invalid) {
      fields[invalid].setAttribute("aria-invalid", "true");
      fields[invalid].setAttribute("aria-describedby", "enquiry-status");
      const key = { journey: "enquiry.invalidJourney", name: "enquiry.invalidName", email: "enquiry.invalidEmail", guests: "enquiry.invalidGuests" }[invalid];
      enquiryMessage(key, true);
      fields[invalid].focus();
      return;
    }
    if (!enquiryToken) {
      enquiryMessage("enquiry.verificationRequired", true);
      return;
    }
    enquiryBusy = true;
    enquirySubmit.disabled = true;
    $("#enquiry-close").disabled = true;
    enquiryMessage("enquiry.sending");
    const payload = {
      journey: fields.journey.value,
      period: fields.period.value,
      guests: fields.guests.value,
      name: fields.name.value,
      email: fields.email.value,
      additional: fields.additional.value,
      website: fields.website.value,
      language: lang,
      turnstileToken: enquiryToken,
      requestId,
      submittedAt,
    };
    try {
      const response = await fetch("/api/enquiry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const outcome = await response.json();
      if (response.ok && outcome.ok === true) {
        enquiryMessage(null);
        enquiryForm.hidden = true;
        $("#enquiry-success").hidden = false;
        $("#enquiry-done").focus();
        return;
      }
      if (outcome.code === "validation" && fields[outcome.field]) {
        fields[outcome.field].setAttribute("aria-invalid", "true");
        fields[outcome.field].setAttribute("aria-describedby", "enquiry-status");
        fields[outcome.field].focus();
        enquiryMessage("enquiry.invalidField", true);
      } else if (outcome.code === "verification" || outcome.code === "verification_unavailable") {
        enquiryMessage("enquiry.verificationError", true);
      } else if (outcome.code === "unavailable") {
        enquiryEnabled = false;
        enquiryMessage("enquiry.unavailable", true);
      } else {
        enquiryMessage("enquiry.deliveryError", true);
      }
      resetEnquiryToken();
    } catch {
      enquiryMessage("enquiry.deliveryError", true);
      resetEnquiryToken();
    } finally {
      enquiryBusy = false;
      enquirySubmit.disabled = !enquiryEnabled;
      $("#enquiry-close").disabled = false;
    }
  });

  // ---------- start ----------
  createMap();
  const startTour = new URLSearchParams(location.search).get("tour");
  loadTour(startTour);
  showPage(routable.some((x) => x.id === startTour) ? "tour" : "home");
  window.WIWI_PROTOTYPE = {
    get map() { return map; },
    get lang() { return lang; },
    get tour() { return tour.id; },
    get page() { return page; },
    selectActivity,
    showOnMap,
    fullRoute,
    setLanguage,
  };
})();

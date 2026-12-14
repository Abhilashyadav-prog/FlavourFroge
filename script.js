"use strict";
/* FlavorForge | FridgeRescue
   Vanilla JS app. Data lives in data.js. Everything is stored per account in localStorage. */

/* ============================================================
   HELPERS
   ============================================================ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const titleCase = s => String(s).replace(/\b\w/g, c => c.toUpperCase());
const debounce = (fn, ms = 150) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

const store = {
    get(key, fallback = null) { try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } },
    del(key) { try { localStorage.removeItem(key); } catch { } },
    sGet(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    sSet(key, value) { try { sessionStorage.setItem(key, value); } catch { } },
    sDel(key) { try { sessionStorage.removeItem(key); } catch { } }
};
const readJSON = (key, fallback) => { try { return JSON.parse(store.get(key, "")) ?? fallback; } catch { return fallback; } };

function toast(message, type = "", ms = 3200) {
    const box = $("#toasts");
    const el = document.createElement("div");
    el.className = "toast " + type;
    el.textContent = message;
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, ms);
}

/* ============================================================
   INGREDIENT NORMALISATION
   ============================================================ */
const INGREDIENT_MAP = new Map(INGREDIENTS.map(([name, cat, emoji]) => [name, { name, cat, emoji }]));
const KNOWN = new Set(INGREDIENT_MAP.keys());
recipes.forEach(r => r.ing.forEach(i => KNOWN.add(i[0])));

function canon(raw) {
    const s = String(raw).trim().toLowerCase().replace(/\s+/g, " ");
    if (!s) return "";
    if (ALIASES[s]) return ALIASES[s];
    if (KNOWN.has(s)) return s;
    const candidates = [s.replace(/ies$/, "y"), s.replace(/es$/, ""), s.replace(/s$/, "")];
    for (const c of candidates) {
        if (ALIASES[c]) return ALIASES[c];
        if (KNOWN.has(c)) return c;
    }
    return s;
}
const emojiFor = name => INGREDIENT_MAP.get(name)?.emoji || "🍽️";

/* ============================================================
   STATE
   ============================================================ */
const state = {
    user: null,                 // { email, name }
    selected: new Set(),        // canonical ingredient names
    soon: new Set(),            // ingredients flagged "use first"
    favorites: new Set(),       // recipe ids
    cart: [],                   // [{ n, done }]
    cooked: []                  // [{ id, ts, used, rescued }]
};

const ui = { diet: "all", quick: false, easy: false, protein: false, ready: false, sort: "match", q: "", cat: "all", chipQ: "", showAll: false };

const userKey = () => "ff2:" + state.user.email;

function saveState() {
    if (!state.user) return;
    store.set(userKey(), JSON.stringify({
        selected: [...state.selected], soon: [...state.soon], favorites: [...state.favorites], cart: state.cart, cooked: state.cooked
    }));
}

function loadState(seedDemo = false) {
    const data = readJSON(userKey(), null);
    state.selected = new Set(data?.selected || []);
    state.soon = new Set(data?.soon || []);
    state.favorites = new Set(data?.favorites || []);
    state.cart = data?.cart || [];
    state.cooked = data?.cooked || [];

    if (!data) {
        // Migrate favourites saved by the first version of the app
        const old = readJSON("flavorFavorites", []);
        if (Array.isArray(old)) old.forEach(id => state.favorites.add(Number(id)));
        if (seedDemo) {
            ["egg", "onion", "tomato", "potato", "bread", "rice", "paneer", "milk"].forEach(i => state.selected.add(i));
            state.soon.add("tomato"); state.soon.add("paneer");
        }
        saveState();
    }
}

/* ============================================================
   MATCHING
   ============================================================ */
function evaluate(recipe) {
    const names = recipe.ing.map(i => i[0]);
    const owned = names.filter(n => state.selected.has(n));
    const missing = names.filter(n => !state.selected.has(n));
    const soonHit = owned.filter(n => state.soon.has(n));
    const pct = Math.round((owned.length / names.length) * 100);
    const score = pct + soonHit.length * 8 - missing.length * 2;
    return { ...recipe, owned, missing, soonHit, pct, score };
}

const SORTERS = {
    match: (a, b) => b.score - a.score || a.time - b.time || a.name.localeCompare(b.name),
    time: (a, b) => a.time - b.time || b.score - a.score,
    missing: (a, b) => a.missing.length - b.missing.length || b.pct - a.pct,
    protein: (a, b) => b.protein - a.protein,
    kcal: (a, b) => a.kcal - b.kcal,
    az: (a, b) => a.name.localeCompare(b.name)
};

function getResults() {
    const hasPantry = state.selected.size > 0;
    const q = ui.q.trim().toLowerCase();
    let list = recipes.map(evaluate);

    list = list.filter(r => {
        if (ui.diet === "veg" && !["veg", "vegan"].includes(r.diet)) return false;
        if (ui.diet === "vegan" && r.diet !== "vegan") return false;
        if (ui.diet === "nonveg" && !["egg", "nonveg"].includes(r.diet)) return false;
        if (ui.quick && r.time > 20) return false;
        if (ui.easy && r.diff !== "Easy") return false;
        if (ui.protein && r.protein < 15) return false;
        if (ui.ready && hasPantry && r.missing.length > 1) return false;
        if (q) {
            const hay = [r.name, r.cuisine, r.diet, ...r.ing.map(i => i[0])].join(" ").toLowerCase();
            if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
        }
        return true;
    });

    const total = list.length;
    let hidden = 0;
    if (hasPantry && !q && !ui.showAll) {
        const visible = list.filter(r => r.pct > 0);
        hidden = total - visible.length;
        list = visible;
    }
    list.sort(SORTERS[ui.sort] || SORTERS.match);
    return { list, hidden, hasPantry };
}

/* ============================================================
   RENDER: PANTRY
   ============================================================ */
const PALETTES = [["#2f7d5b", "#a8d5a2"], ["#c8793a", "#f4c27a"], ["#a23e48", "#f0a5a0"], ["#3b6f8f", "#9ccfe0"],
                  ["#7a5195", "#d4b3e6"], ["#bb8a1f", "#f2dc8c"], ["#2d6a6a", "#9fd9c8"], ["#a65b2f", "#f0b48c"]];
const palette = id => { const [a, b] = PALETTES[id % PALETTES.length]; return `--g1:${a};--g2:${b}`; };

function renderCatTabs() {
    const tabs = [{ id: "all", label: "All", icon: "✨" }, ...CATEGORIES];
    $("#catTabs").innerHTML = tabs.map(t =>
        `<button type="button" class="cat-tab ${ui.cat === t.id ? "active" : ""}" data-act="cat" data-cat="${t.id}" role="tab" aria-selected="${ui.cat === t.id}">${t.icon} ${t.label}</button>`
    ).join("");
}

function renderChips() {
    const q = ui.chipQ.trim().toLowerCase();
    const items = INGREDIENTS.filter(([name, cat]) =>
        (ui.cat === "all" || cat === ui.cat) && (!q || name.includes(q)));
    $("#ingredientTags").innerHTML = items.length
        ? items.map(([name, , emoji]) => {
            const on = state.selected.has(name);
            return `<button type="button" class="ingredient-tag ${on ? "selected" : ""}" data-act="toggle-ing" data-ing="${esc(name)}" aria-pressed="${on}">
                        <span aria-hidden="true">${on ? "✓" : emoji}</span>${esc(titleCase(name))}</button>`;
        }).join("")
        : `<p class="no-chips">No match. Press <b>Enter</b> in the box below to add "${esc(ui.chipQ)}" as your own ingredient.</p>`;
}

function renderSelected() {
    $("#selectedCount").textContent = state.selected.size + " selected";
    const list = $("#selectedList");
    if (!state.selected.size) {
        list.textContent = "Select ingredients to get started.";
        return;
    }
    list.innerHTML = [...state.selected].map(name => {
        const soon = state.soon.has(name);
        return `<span class="selected-item ${soon ? "soon" : ""}">${esc(titleCase(name))}
            <button type="button" data-act="toggle-soon" data-ing="${esc(name)}" aria-pressed="${soon}" title="${soon ? "Remove use-first flag" : "Use this first (expiring soon)"}" aria-label="Flag ${esc(name)} as use first">⏰</button>
            <button type="button" data-act="remove-ing" data-ing="${esc(name)}" aria-label="Remove ${esc(name)}">×</button></span>`;
    }).join("");
}

function renderPresets() {
    const presets = [
        ["🍳 Quick breakfast", ["egg", "bread", "onion", "tomato", "milk", "butter"]],
        ["🍝 Pasta night", ["pasta", "garlic", "tomato", "cheese", "butter", "milk"]],
        ["🌱 Vegan basics", ["rice", "onion", "tomato", "potato", "chickpeas", "cucumber", "lemon"]],
        ["🍛 Desi dinner", ["onion", "tomato", "potato", "paneer", "rice", "garlic", "ginger", "green chilli"]]
    ];
    $("#presets").insertAdjacentHTML("beforeend", presets.map(([label, items], i) =>
        `<button type="button" class="preset" data-act="preset" data-i="${i}">${label}</button>`).join(""));
    $("#presets").presets = presets;
}

/* ============================================================
   RENDER: RECIPE CARDS
   ============================================================ */
const DIET_LABEL = { vegan: "Vegan", veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-veg" };

function cardHTML(r, i = 0) {
    const hasPantry = state.selected.size > 0;
    const fav = state.favorites.has(r.id);
    const tags = [];
    if (hasPantry && r.pct === 100) tags.push(`<span class="tag ready">✓ Ready to cook</span>`);
    else if (hasPantry && r.missing.length === 1) tags.push(`<span class="tag almost">Just 1 missing</span>`);
    if (r.soonHit.length) tags.push(`<span class="tag soon">⏰ Uses ${esc(r.soonHit[0])}${r.soonHit.length > 1 ? " +" + (r.soonHit.length - 1) : ""}</span>`);

    const chips = hasPantry
        ? r.ing.map(([n]) => `<span class="ing-chip ${state.selected.has(n) ? "have" : "miss"}">${esc(n)}</span>`).join("")
        : r.ing.map(([n]) => `<span class="ing-chip">${esc(n)}</span>`).join("");

    return `<article class="recipe-card" style="--i:${Math.min(i, 12)}">
        <div class="card-art" style="${palette(r.id)}" data-act="view" data-id="${r.id}">
            <div class="card-tags">${tags.join("")}</div>
            <button type="button" class="heart ${fav ? "on" : ""}" data-act="save" data-id="${r.id}" aria-pressed="${fav}" aria-label="${fav ? "Remove from favorites" : "Save to favorites"}">${fav ? "♥" : "♡"}</button>
            <span class="art-emoji" aria-hidden="true">${r.e}</span>
        </div>
        <div class="recipe-info">
            <div class="recipe-top">
                <span class="cuisine">${esc(r.cuisine)}</span>
                <span class="diet-dot ${r.diet}" title="${DIET_LABEL[r.diet]}" role="img" aria-label="${DIET_LABEL[r.diet]}"></span>
            </div>
            <h3 data-act="view" data-id="${r.id}">${esc(r.name)}</h3>
            ${hasPantry ? `<div class="match-row"><span class="match">${r.pct}% MATCH</span><span class="match-bar"><i style="width:${r.pct}%"></i></span></div>` : ""}
            <div class="ing-chips">${chips}</div>
            <div class="recipe-meta"><span>◷ ${r.time} min</span><span>${r.diff}</span><span>🔥 ${r.kcal} kcal</span><span>💪 ${r.protein}g</span></div>
            <div class="recipe-actions">
                <button type="button" data-act="view" data-id="${r.id}">View Recipe</button>
                <button type="button" data-act="save" data-id="${r.id}">${fav ? "♥ Saved" : "♡ Save"}</button>
            </div>
        </div>
    </article>`;
}

function renderRecipes(animate = false) {
    const { list, hidden, hasPantry } = getResults();
    const grid = $("#recipeResults");
    grid.classList.toggle("animate", animate);

    const summary = $("#resultsSummary");
    if (!list.length) {
        summary.textContent = "";
        grid.innerHTML = `<div class="empty-state"><span>🔍</span><h3>No recipes match those filters.</h3>
            <p>Try removing a filter or adding more ingredients to your pantry.</p>
            <button type="button" class="ghost-btn" data-act="reset-filters">Reset filters</button></div>`;
        return;
    }

    if (hasPantry) {
        const ready = list.filter(r => r.pct === 100).length;
        summary.innerHTML = `<b>${list.length}</b> recipe${list.length === 1 ? "" : "s"} from your pantry` +
            (ready ? ` · <b>${ready}</b> ready to cook now` : "") +
            (hidden ? ` · <button type="button" class="link-btn" style="margin:0" data-act="show-all">show ${hidden} more I can't make yet</button>` : "") +
            (ui.showAll ? ` · <button type="button" class="link-btn" style="margin:0" data-act="hide-all">hide non-matches</button>` : "");
    } else {
        summary.innerHTML = `Showing all <b>${list.length}</b> recipes. Pick ingredients above to rank them by what you already have.`;
    }
    grid.innerHTML = list.map(cardHTML).join("");
}

function renderFavorites() {
    const box = $("#favoriteResults");
    const saved = recipes.filter(r => state.favorites.has(r.id)).map(evaluate);
    box.classList.remove("animate");
    if (!saved.length) {
        box.innerHTML = `<div class="empty-state"><span>♡</span><h3>Nothing saved yet.</h3>
            <p>Tap the heart on any recipe to keep it here.</p>
            <a class="ghost-btn" href="#recipes" style="display:inline-block;text-decoration:none;margin-top:16px">Browse recipes</a></div>`;
        return;
    }
    box.innerHTML = saved.map(cardHTML).join("");
}

function renderKitchen() {
    const used = state.cooked.reduce((n, c) => n + c.used, 0);
    const rescued = state.cooked.reduce((n, c) => n + c.rescued, 0);
    $("#statGrid").innerHTML = [
        ["🍽️", state.cooked.length, "Meals cooked"],
        ["🥕", used, "Ingredients used up"],
        ["⏰", rescued, "Expiring items rescued"],
        ["♥", state.favorites.size, "Favorites saved"]
    ].map(([icon, n, label]) => `<div class="stat"><span aria-hidden="true">${icon}</span><strong>${n}</strong><small>${label}</small></div>`).join("");

    const cooked = [...state.cooked].reverse().slice(0, 5);
    $("#cookedList").innerHTML = cooked.length
        ? cooked.map(c => {
            const r = recipes.find(x => x.id === c.id);
            return r ? `<div class="cooked-row"><span>${r.e} ${esc(r.name)}</span><small>${new Date(c.ts).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</small></div>` : "";
        }).join("")
        : `<p class="muted" style="text-align:left">Nothing cooked yet. Finish a recipe in cooking mode to log it here.</p>`;

    const cart = state.cart.slice(0, 6);
    $("#kitchenCart").innerHTML = cart.length
        ? cart.map(c => `<div class="cooked-row"><span style="text-transform:capitalize;${c.done ? "text-decoration:line-through;opacity:.5" : ""}">${esc(c.n)}</span><small>${c.done ? "bought" : "to buy"}</small></div>`).join("") +
          (state.cart.length > 6 ? `<small class="muted" style="text-align:left">+ ${state.cart.length - 6} more</small>` : "")
        : `<p class="muted" style="text-align:left">Your list is empty. Add missing ingredients from any recipe.</p>`;
}

function renderCartUI() {
    const pending = state.cart.filter(c => !c.done).length;
    const badge = $("#cartBadge");
    badge.hidden = pending === 0;
    badge.textContent = pending;

    $("#cartList").innerHTML = state.cart.length
        ? state.cart.map((c, i) => `<li class="${c.done ? "done" : ""}">
            <input type="checkbox" data-act="cart-check" data-i="${i}" ${c.done ? "checked" : ""} aria-label="Bought ${esc(c.n)}">
            <span>${esc(c.n)}</span><button type="button" data-act="cart-del" data-i="${i}" aria-label="Remove ${esc(c.n)}">×</button></li>`).join("")
        : `<li class="cart-empty">🛒<br>Your shopping list is empty.<br>Add missing ingredients from a recipe.</li>`;
}

function refreshAll({ animate = false } = {}) {
    renderChips(); renderSelected(); renderRecipes(animate); renderFavorites(); renderKitchen(); renderCartUI();
    if (modal.id) renderModal();
}

/* ============================================================
   ACTIONS: PANTRY / FAVORITES / CART
   ============================================================ */
function setIngredient(name, on) {
    if (on) state.selected.add(name);
    else { state.selected.delete(name); state.soon.delete(name); }
    saveState();
    refreshAll();
}

function toggleFavorite(id) {
    const r = recipes.find(x => x.id === id);
    if (!r) return;
    if (state.favorites.has(id)) { state.favorites.delete(id); toast("Removed from favorites"); }
    else { state.favorites.add(id); toast(`♥ Saved "${r.name}"`, "ok"); }
    saveState();
    refreshAll();
    $$(`.heart[data-id="${id}"]`).forEach(h => { h.classList.add("pulse"); });
}

function addToCart(names) {
    let added = 0;
    names.forEach(raw => {
        const n = String(raw).trim().toLowerCase();
        if (n && !state.cart.some(c => c.n === n)) { state.cart.push({ n, done: false }); added++; }
    });
    saveState(); renderCartUI(); renderKitchen();
    toast(added ? `🛒 Added ${added} item${added > 1 ? "s" : ""} to your shopping list` : "Already on your shopping list", added ? "ok" : "");
}

function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise((resolve, reject) => {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy") ? resolve() : reject(); } catch (e) { reject(e); } finally { ta.remove(); }
    });
}

/* ============================================================
   OVERLAYS (modal, drawer, cooking mode) + focus handling
   ============================================================ */
const overlays = { lastFocus: null };
function lockScroll() { document.body.classList.toggle("modal-open", !!$(".modal.show, .cook-overlay.show, .drawer.show")); }

function trapTab(e, container) {
    if (e.key !== "Tab") return;
    const f = $$('button:not([disabled]), a[href], input:not([disabled]), select, [tabindex]:not([tabindex="-1"])', container).filter(el => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/* ---------- Recipe modal ---------- */
const modal = { id: null, servings: 2, done: new Set() };

function openRecipe(id) {
    if (!recipes.some(r => r.id === id)) return;
    overlays.lastFocus = document.activeElement;
    modal.id = id; modal.servings = 2; modal.done = new Set();
    renderModal();
    const el = $("#recipeModal");
    el.classList.add("show"); el.setAttribute("aria-hidden", "false");
    $("#modalContent").scrollTop = 0;
    lockScroll();
    $("#closeModal").focus();
}

function closeRecipe() {
    modal.id = null;
    const el = $("#recipeModal");
    el.classList.remove("show"); el.setAttribute("aria-hidden", "true");
    lockScroll();
    overlays.lastFocus?.focus?.();
}

function fmtNum(n) {
    if (n >= 10) return String(Math.round(n));
    const r = Math.round(n * 4) / 4 || 0.25;
    const whole = Math.floor(r);
    const frac = { 0: "", 0.25: "¼", 0.5: "½", 0.75: "¾" }[r - whole];
    return (whole ? whole : "") + frac;
}
function fmtAmount(amount, unit, mult) {
    let n = amount * mult;
    if (unit === "g" || unit === "ml") n = Math.max(5, Math.round(n / 5) * 5);
    const text = (unit === "g" || unit === "ml") ? String(n) : fmtNum(n);
    const singular = { cloves: "clove", slices: "slice", cup: "cup", pcs: "" };
    let u = unit;
    if (unit === "pcs") u = "";
    else if (n <= 1 && singular[unit] !== undefined) u = singular[unit];
    else if (n > 1 && unit === "cup") u = "cups";
    return `${text}${u ? " " + u : ""}`;
}

function normSteps(r) { return r.steps.map(s => Array.isArray(s) ? { text: s[0], min: s[1] } : { text: s }); }

function renderModal() {
    const r0 = recipes.find(x => x.id === modal.id);
    if (!r0) return;
    const r = evaluate(r0);
    const mult = modal.servings / 2;
    const hasPantry = state.selected.size > 0;
    const fav = state.favorites.has(r.id);
    const steps = normSteps(r);

    let banner = "";
    if (hasPantry) {
        banner = r.missing.length === 0
            ? `<div class="match-banner">✓ You have everything you need. Time to cook!</div>`
            : `<div class="match-banner part">You have ${r.owned.length} of ${r.ing.length} ingredients (${r.pct}%). Missing: ${r.missing.map(m => esc(titleCase(m))).join(", ")}.</div>`;
    } else {
        banner = `<div class="match-banner part">Add ingredients to your pantry to see what you're missing.</div>`;
    }

    const swaps = hasPantry ? r.missing.filter(m => SUBSTITUTES[m]) : [];

    $("#modalBody").innerHTML = `
        <div class="modal-art" style="${palette(r.id)}"><span class="art-emoji" aria-hidden="true">${r.e}</span></div>
        <div class="modal-pad">
            <span class="eyebrow" style="color:var(--gold-strong)">FLAVORFORGE / ${esc(r.cuisine.toUpperCase())}</span>
            <h2 id="modalTitle">${esc(r.name)}</h2>
            <div class="meta-pills">
                <span>◷ ${r.time} min</span><span>${r.diff}</span><span>🔥 ${r.kcal} kcal / serving</span>
                <span>💪 ${r.protein} g protein</span><span>${DIET_LABEL[r.diet]}</span>
            </div>
            ${banner}

            <div class="serving-control" role="group" aria-label="Servings">
                <strong>Servings:</strong>
                <button type="button" data-act="serv" data-d="-1" aria-label="Fewer servings">−</button>
                <strong aria-live="polite">${modal.servings}</strong>
                <button type="button" data-act="serv" data-d="1" aria-label="More servings">+</button>
            </div>

            <h3>Ingredients</h3>
            <ul class="ing-list">
                ${r.ing.map(([n, amt, unit]) => {
                    const have = state.selected.has(n);
                    return `<li class="${have ? "have" : "miss"}"><span class="mark" aria-hidden="true">${have ? "✓" : "+"}</span>
                        <span>${esc(titleCase(n))}</span>${state.soon.has(n) ? `<span class="soon-tag">⏰ use first</span>` : ""}
                        <span class="amt">${fmtAmount(amt, unit, mult)}</span></li>`;
                }).join("")}
            </ul>
            <p class="pantry-note"><b>Pantry staples:</b> ${r.pantry.map(esc).join(", ")}</p>

            ${swaps.length ? `<h3>Smart substitutions</h3>` + swaps.map(m => `
                <div class="swap">✦ No <b>${esc(m)}</b>? Try: ${SUBSTITUTES[m].map(esc).join(" · ")}</div>`).join("") : ""}

            <h3>Cooking instructions <small style="font-weight:400;color:var(--muted);font-size:12px">(tap a step to tick it off)</small></h3>
            <ol class="steps">
                ${steps.map((s, i) => `<li data-act="step" data-i="${i}" class="${modal.done.has(i) ? "done" : ""}">
                    <span>${esc(s.text)}${s.min ? `<span class="t">⏱ ${s.min} min</span>` : ""}</span></li>`).join("")}
            </ol>
            <div class="tip">💡 <b>Chef's tip:</b> ${esc(r.tip)}</div>

            <div class="modal-actions">
                <button type="button" class="primary-btn" data-act="cook-start" data-id="${r.id}">👩‍🍳 Start cooking mode</button>
                <button type="button" class="ghost-btn" data-act="save" data-id="${r.id}" id="modalSave">${fav ? "♥ Remove Favorite" : "♡ Save Recipe"}</button>
                ${hasPantry && r.missing.length ? `<button type="button" class="ghost-btn" data-act="add-missing" data-id="${r.id}">🛒 Add ${r.missing.length} missing to list</button>` : ""}
                <button type="button" class="ghost-btn" data-act="share" data-id="${r.id}">📤 Share</button>
                <button type="button" class="ghost-btn" data-act="print">🖨 Print</button>
            </div>
        </div>`;
}

/* ---------- Shopping drawer ---------- */
function openCart() {
    overlays.lastFocus = document.activeElement;
    renderCartUI();
    $("#cartDrawer").classList.add("show"); $("#cartDrawer").setAttribute("aria-hidden", "false");
    $("#drawerBackdrop").classList.add("show");
    lockScroll();
    $("#cartInput").focus();
}
function closeCart() {
    $("#cartDrawer").classList.remove("show"); $("#cartDrawer").setAttribute("aria-hidden", "true");
    $("#drawerBackdrop").classList.remove("show");
    lockScroll();
    overlays.lastFocus?.focus?.();
}

/* ---------- Cooking mode ---------- */
const cook = { rec: null, steps: [], idx: 0, timer: null, speak: false };
const speechOK = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

function startCook(id) {
    const r = recipes.find(x => x.id === id);
    if (!r) return;
    cook.rec = r; cook.steps = normSteps(r); cook.idx = 0;
    if (modal.id) closeRecipe();
    overlays.lastFocus = document.activeElement;
    $("#cookTitle").textContent = r.name;
    $("#cookSpeak").hidden = !speechOK;
    const el = $("#cookMode");
    el.classList.add("show"); el.setAttribute("aria-hidden", "false");
    lockScroll();
    renderCook();
    $("#cookNext").focus();
}

function stopTimer() { if (cook.timer?.id) clearInterval(cook.timer.id); cook.timer = null; }

function exitCook() {
    stopTimer();
    if (speechOK) speechSynthesis.cancel();
    const el = $("#cookMode");
    el.classList.remove("show"); el.setAttribute("aria-hidden", "true");
    lockScroll();
    cook.rec = null;
}

const mmss = s => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

function renderCook() {
    const n = cook.steps.length;
    stopTimer();
    $("#cookBar").style.width = Math.min(100, (cook.idx / n) * 100) + "%";
    $("#cookPrev").disabled = cook.idx === 0;
    $("#cookPrev").style.visibility = cook.idx === 0 ? "hidden" : "visible";
    const box = $("#cookStep");

    if (cook.idx >= n) {
        const owned = cook.rec.ing.filter(i => state.selected.has(i[0])).length;
        $("#cookCount").textContent = "All done!";
        $("#cookNext").hidden = true;
        box.innerHTML = `<div class="ready-box">
            <div style="font-size:72px">🎉</div>
            <p>Bon appétit!<br><small style="font-size:16px;font-family:'DM Sans',sans-serif;color:#BBC8C0">${esc(cook.rec.name)} is ready to serve.</small></p>
            ${owned ? `<label><input type="checkbox" id="useUp" checked> Remove the ${owned} ingredient${owned > 1 ? "s" : ""} I used from my pantry</label>` : ""}
            <button type="button" class="primary-btn" data-act="finish-cook">✅ Mark as cooked</button>
            <button type="button" class="ghost-btn light" data-act="cook-back">Back to recipe</button></div>`;
        speak("Bon appétit! Your dish is ready.");
        return;
    }

    const s = cook.steps[cook.idx];
    $("#cookNext").hidden = false;
    $("#cookNext").textContent = cook.idx === n - 1 ? "Finish ✓" : "Next →";
    $("#cookCount").textContent = `Step ${cook.idx + 1} of ${n}`;
    box.innerHTML = `<span class="num">STEP ${cook.idx + 1}</span><p>${esc(s.text)}</p>` + (s.min ? `
        <div class="timer-box" id="timerBox"><span style="font-size:12px;letter-spacing:2px;color:#BBC8C0">TIMER</span>
        <span class="time" id="timerTime">${mmss(s.min * 60)}</span>
        <div class="timer-btns"><button type="button" class="primary-btn" id="timerToggle" data-act="timer-toggle">▶ Start</button>
        <button type="button" class="ghost-btn light" data-act="timer-reset">↺ Reset</button></div></div>` : "");
    if (s.min) cook.timer = { total: s.min * 60, left: s.min * 60, running: false, id: null, end: 0 };
    speak(s.text);
}

function timerToggle() {
    const t = cook.timer;
    if (!t) return;
    if (t.running) {
        clearInterval(t.id); t.running = false;
        $("#timerToggle").textContent = "▶ Resume";
        return;
    }
    if (t.left <= 0) t.left = t.total;
    t.running = true; t.end = Date.now() + t.left * 1000;
    $("#timerBox").classList.remove("done");
    $("#timerToggle").textContent = "❚❚ Pause";
    t.id = setInterval(() => {
        t.left = Math.max(0, Math.ceil((t.end - Date.now()) / 1000));
        $("#timerTime").textContent = mmss(t.left);
        if (t.left <= 0) {
            clearInterval(t.id); t.running = false;
            $("#timerBox").classList.add("done");
            $("#timerToggle").textContent = "▶ Restart";
            beep(); toast("⏱ Timer finished!", "ok", 5000);
            if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
            speak("Timer finished.");
        }
    }, 250);
}
function timerReset() {
    const t = cook.timer;
    if (!t) return;
    clearInterval(t.id); t.running = false; t.left = t.total;
    $("#timerTime").textContent = mmss(t.total);
    $("#timerToggle").textContent = "▶ Start";
    $("#timerBox").classList.remove("done");
}

function beep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        [0, 0.35, 0.7].forEach(delay => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
            g.gain.setValueAtTime(0.2, ctx.currentTime + delay);
            g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.3);
            o.start(ctx.currentTime + delay); o.stop(ctx.currentTime + delay + 0.32);
        });
    } catch { /* audio blocked */ }
}

function speak(text) {
    if (!speechOK || !cook.speak) return;
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

function finishCook() {
    const r = cook.rec;
    const removeUsed = $("#useUp")?.checked;
    const owned = r.ing.map(i => i[0]).filter(n => state.selected.has(n));
    const rescued = owned.filter(n => state.soon.has(n)).length;
    state.cooked.push({ id: r.id, ts: Date.now(), used: owned.length, rescued });
    if (removeUsed) owned.forEach(n => { state.selected.delete(n); state.soon.delete(n); });
    saveState();
    exitCook();
    refreshAll();
    toast(`🍽️ Logged "${r.name}"${rescued ? ` and rescued ${rescued} expiring item${rescued > 1 ? "s" : ""}!` : "!"}`, "ok", 4500);
    $("#kitchen").scrollIntoView({ behavior: "smooth" });
}

/* ============================================================
   SHARE
   ============================================================ */
function shareRecipe(id) {
    const r = recipes.find(x => x.id === id);
    const mult = modal.id === id ? modal.servings / 2 : 1;
    const text = `${r.name} (${r.time} min, ${r.diff})\n\nIngredients:\n` +
        r.ing.map(([n, a, u]) => `- ${titleCase(n)}: ${fmtAmount(a, u, mult)}`).join("\n") +
        `\n\nMethod:\n` + normSteps(r).map((s, i) => `${i + 1}. ${s.text}`).join("\n") + `\n\nMade with FlavorForge`;
    if (navigator.share) {
        navigator.share({ title: r.name, text }).catch(() => { });
    } else {
        copyText(text).then(() => toast("📋 Recipe copied to clipboard", "ok"), () => toast("Couldn't copy the recipe", "err"));
    }
}

/* ============================================================
   EVENT DELEGATION
   ============================================================ */
document.addEventListener("click", e => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    const id = Number(el.dataset.id);

    switch (act) {
        case "toggle-ing": setIngredient(el.dataset.ing, !state.selected.has(el.dataset.ing)); break;
        case "remove-ing": setIngredient(el.dataset.ing, false); break;
        case "toggle-soon": {
            const n = el.dataset.ing;
            state.soon.has(n) ? state.soon.delete(n) : state.soon.add(n);
            if (state.soon.has(n)) toast(`⏰ ${titleCase(n)} will be prioritised in your results`, "warn");
            saveState(); refreshAll(); break;
        }
        case "cat": ui.cat = el.dataset.cat; renderCatTabs(); renderChips(); break;
        case "preset": {
            const [label, items] = $("#presets").presets[Number(el.dataset.i)];
            items.forEach(i => state.selected.add(i));
            saveState(); refreshAll();
            toast(`${label.split(" ").slice(1).join(" ")} added to your pantry`, "ok"); break;
        }
        case "view": openRecipe(id); break;
        case "save": toggleFavorite(id); break;
        case "serv": modal.servings = Math.min(12, Math.max(1, modal.servings + Number(el.dataset.d))); renderModal(); break;
        case "step": {
            const i = Number(el.dataset.i);
            modal.done.has(i) ? modal.done.delete(i) : modal.done.add(i);
            el.classList.toggle("done"); break;
        }
        case "add-missing": addToCart(evaluate(recipes.find(r => r.id === id)).missing); break;
        case "share": shareRecipe(id); break;
        case "print": window.print(); break;
        case "cook-start": startCook(id); break;
        case "cook-back": { const rid = cook.rec.id; exitCook(); openRecipe(rid); break; }
        case "finish-cook": finishCook(); break;
        case "timer-toggle": timerToggle(); break;
        case "timer-reset": timerReset(); break;
        case "reset-filters":
            Object.assign(ui, { diet: "all", quick: false, easy: false, protein: false, ready: false, q: "", showAll: false });
            $("#recipeSearch").value = ""; syncFilterUI(); renderRecipes(true); break;
        case "show-all": ui.showAll = true; renderRecipes(true); break;
        case "hide-all": ui.showAll = false; renderRecipes(true); break;
        case "cart-check": state.cart[Number(el.dataset.i)].done = el.checked; saveState(); renderCartUI(); renderKitchen(); break;
        case "cart-del": state.cart.splice(Number(el.dataset.i), 1); saveState(); renderCartUI(); renderKitchen(); break;
    }
});

/* Pantry controls */
function addCustomIngredient() {
    const input = $("#customIngredient");
    const name = canon(input.value).slice(0, 40);
    if (!name) { input.focus(); return; }
    if (state.selected.has(name)) { toast(`${titleCase(name)} is already in your pantry`); input.value = ""; return; }
    state.selected.add(name);
    input.value = "";
    saveState(); refreshAll();
    if (!KNOWN.has(name)) toast(`Added ${titleCase(name)}. None of our recipes use it yet, but it's saved in your pantry.`, "warn", 4500);
}
$("#addIngredient").addEventListener("click", addCustomIngredient);
$("#customIngredient").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addCustomIngredient(); } });

$("#chipSearch").addEventListener("input", debounce(e => { ui.chipQ = e.target.value; renderChips(); }, 100));
$("#chipSearch").addEventListener("keydown", e => {
    if (e.key === "Enter" && ui.chipQ.trim()) {
        e.preventDefault();
        const exact = canon(ui.chipQ);
        if (KNOWN.has(exact) && !state.selected.has(exact)) { state.selected.add(exact); }
        else if (!KNOWN.has(exact)) { $("#customIngredient").value = ui.chipQ; addCustomIngredient(); }
        e.target.value = ""; ui.chipQ = ""; saveState(); refreshAll();
    }
});

$("#clearPantry").addEventListener("click", () => {
    if (!state.selected.size) return;
    state.selected.clear(); state.soon.clear();
    saveState(); refreshAll();
    toast("Pantry cleared");
});

$("#findRecipes").addEventListener("click", () => {
    if (!state.selected.size) {
        toast("Pick at least one ingredient to get ranked matches. Showing every recipe for now.", "warn", 4200);
    } else {
        const { list } = getResults();
        const ready = list.filter(r => r.pct === 100).length;
        toast(`Found ${list.length} recipe${list.length === 1 ? "" : "s"}${ready ? `, ${ready} ready to cook` : ""}!`, "ok");
    }
    renderRecipes(true);
    $("#recipes").scrollIntoView({ behavior: "smooth" });
});

/* Recipe toolbar */
function syncFilterUI() {
    $$("#filters .filter[data-diet]").forEach(b => b.classList.toggle("active", b.dataset.diet === ui.diet));
    $$("#filters .filter[data-toggle]").forEach(b => {
        b.classList.toggle("active", ui[b.dataset.toggle]);
        b.setAttribute("aria-pressed", ui[b.dataset.toggle]);
    });
    $("#sortSelect").value = ui.sort;
}
$("#filters").addEventListener("click", e => {
    const b = e.target.closest(".filter");
    if (!b) return;
    if (b.dataset.diet) ui.diet = b.dataset.diet;
    if (b.dataset.toggle) {
        ui[b.dataset.toggle] = !ui[b.dataset.toggle];
        if (b.dataset.toggle === "ready" && ui.ready && !state.selected.size) toast("Add some pantry ingredients first, then this shows what you can cook now.", "warn");
    }
    syncFilterUI(); renderRecipes(true);
});
$("#sortSelect").addEventListener("change", e => { ui.sort = e.target.value; renderRecipes(true); });
$("#recipeSearch").addEventListener("input", debounce(e => { ui.q = e.target.value; renderRecipes(true); }, 160));

function surprise() {
    let pool = recipes;
    if (state.selected.size) {
        const good = recipes.map(evaluate).filter(r => r.pct >= 50);
        if (good.length) pool = good;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    toast(`🎲 How about ${pick.name}?`, "ok");
    openRecipe(pick.id);
}
$("#surprise").addEventListener("click", surprise);
$("#surpriseHero").addEventListener("click", surprise);

/* Cart drawer */
$("#cartButton").addEventListener("click", openCart);
$("#openCart2").addEventListener("click", openCart);
$("#closeCart").addEventListener("click", closeCart);
$("#drawerBackdrop").addEventListener("click", closeCart);
$("#cartForm").addEventListener("submit", e => {
    e.preventDefault();
    const input = $("#cartInput");
    if (input.value.trim()) addToCart([input.value.slice(0, 40)]);
    input.value = ""; input.focus();
});
$("#cartToPantry").addEventListener("click", () => {
    const bought = state.cart.filter(c => c.done);
    if (!bought.length) { toast("Tick the items you've bought first.", "warn"); return; }
    bought.forEach(c => state.selected.add(canon(c.n)));
    state.cart = state.cart.filter(c => !c.done);
    saveState(); refreshAll();
    toast(`✓ ${bought.length} item${bought.length > 1 ? "s" : ""} moved to your pantry`, "ok");
});
$("#cartCopy").addEventListener("click", () => {
    const items = state.cart.filter(c => !c.done).map(c => "- " + titleCase(c.n));
    if (!items.length) { toast("Nothing to copy yet."); return; }
    copyText("Shopping list (FlavorForge)\n" + items.join("\n")).then(() => toast("📋 List copied", "ok"), () => toast("Couldn't copy the list", "err"));
});
$("#cartClear").addEventListener("click", () => {
    if (!state.cart.length) return;
    state.cart = []; saveState(); renderCartUI(); renderKitchen(); toast("Shopping list cleared");
});

/* Modal + cooking mode */
$("#closeModal").addEventListener("click", closeRecipe);
$("#recipeModal").addEventListener("click", e => { if (e.target.id === "recipeModal") closeRecipe(); });
$("#cookExit").addEventListener("click", exitCook);
$("#cookNext").addEventListener("click", () => { cook.idx = Math.min(cook.steps.length, cook.idx + 1); renderCook(); });
$("#cookPrev").addEventListener("click", () => { cook.idx = Math.max(0, cook.idx - 1); renderCook(); });
$("#cookSpeak").addEventListener("click", e => {
    cook.speak = !cook.speak;
    e.currentTarget.setAttribute("aria-pressed", cook.speak);
    e.currentTarget.textContent = cook.speak ? "🔊 Reading aloud" : "🔊 Read aloud";
    if (cook.speak) { const s = cook.steps[cook.idx]; speak(s ? s.text : "Bon appétit!"); } else speechSynthesis.cancel();
});

document.addEventListener("keydown", e => {
    if (!state.user) return;
    const cookOpen = $("#cookMode").classList.contains("show");
    if (e.key === "Escape") {
        if (cookOpen) exitCook();
        else if ($("#recipeModal").classList.contains("show")) closeRecipe();
        else if ($("#cartDrawer").classList.contains("show")) closeCart();
        else $("#mainNav").classList.remove("open");
        return;
    }
    if (cookOpen) {
        if (e.key === "ArrowRight" && !e.target.matches("input")) $("#cookNext").hidden || $("#cookNext").click();
        if (e.key === "ArrowLeft" && !e.target.matches("input")) $("#cookPrev").click();
        trapTab(e, $("#cookMode"));
    } else if ($("#recipeModal").classList.contains("show")) trapTab(e, $("#recipeModal"));
    else if ($("#cartDrawer").classList.contains("show")) trapTab(e, $("#cartDrawer"));
});

/* ============================================================
   NAV, THEME, SCROLL EFFECTS
   ============================================================ */
function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    store.set("ff-theme", t);
    $("#themeToggle").textContent = t === "dark" ? "☀️" : "🌙";
    $("meta[name=theme-color]").content = t === "dark" ? "#0C1F1A" : "#102B24";
}
$("#themeToggle").addEventListener("click", () =>
    applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"));
applyTheme(document.documentElement.getAttribute("data-theme") || "light");

$("#menuToggle").addEventListener("click", () => {
    const open = $("#mainNav").classList.toggle("open");
    $("#menuToggle").setAttribute("aria-expanded", open);
    $("#menuToggle").textContent = open ? "✕" : "☰";
});
$("#mainNav").addEventListener("click", e => {
    if (e.target.closest("a")) { $("#mainNav").classList.remove("open"); $("#menuToggle").textContent = "☰"; }
});

const onScroll = () => {
    $("#toTop").hidden = window.scrollY < 700;
};
window.addEventListener("scroll", onScroll, { passive: true });
$("#toTop").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

function setupObservers() {
    const reveals = $$(".reveal");
    if (!("IntersectionObserver" in window)) { reveals.forEach(r => r.classList.add("in")); return; }
    const io = new IntersectionObserver(entries => entries.forEach(en => {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
    }), { threshold: 0.12 });
    reveals.forEach(r => io.observe(r));

    const spy = new IntersectionObserver(entries => entries.forEach(en => {
        if (en.isIntersecting) $$("#mainNav a").forEach(a => a.classList.toggle("active", a.dataset.spy === en.target.id));
    }), { rootMargin: "-45% 0px -50% 0px" });
    ["home", "pantry", "recipes", "favorites", "kitchen"].forEach(id => spy.observe($("#" + id)));
}

function countUp() {
    const targets = { recipes: recipes.length, ingredients: INGREDIENTS.length };
    $$("[data-count]").forEach(el => {
        const end = targets[el.dataset.count];
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = end + "+"; return; }
        const t0 = performance.now();
        const step = now => {
            const p = Math.min(1, (now - t0) / 1100);
            el.textContent = Math.round(end * (1 - Math.pow(1 - p, 3))) + (p === 1 && el.dataset.count === "recipes" ? "+" : "");
            if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    });
}

/* ============================================================
   ACCOUNT / LOGIN
   Demo-only browser authentication: accounts live in this browser's localStorage.
   ============================================================ */
let authMode = "login";
const authScreen = $("#authScreen"), authForm = $("#authForm"), authName = $("#authName"), nameLabel = $("#nameLabel"),
      authEmail = $("#authEmail"), authPassword = $("#authPassword"), authMessage = $("#authMessage");
const DEMO = { email: "demo@flavorforge.app", password: "demo12345", name: "Demo Chef" };

const readAccounts = () => readJSON("flavorForgeAccounts", {});
const writeAccounts = a => store.set("flavorForgeAccounts", JSON.stringify(a));

function authError(msg) { authMessage.classList.remove("success"); authMessage.textContent = msg; }
function authOk(msg) { authMessage.classList.add("success"); authMessage.textContent = msg; }

function setAuthMode(mode) {
    authMode = mode;
    const signup = mode === "signup";
    $("#loginTab").classList.toggle("active", !signup);
    $("#signupTab").classList.toggle("active", signup);
    $("#authHeading").textContent = signup ? "Create your account" : "Welcome back";
    $("#authDescription").textContent = signup ? "Join FlavorForge and keep your favorite recipes close." : "Log in to discover recipes made from what you have.";
    authName.hidden = !signup; nameLabel.hidden = !signup; authName.required = signup;
    $("#strength").hidden = !signup;
    authPassword.autocomplete = signup ? "new-password" : "current-password";
    $("#authSubmit").textContent = signup ? "Create account" : "Log in";
    authMessage.textContent = ""; authMessage.classList.remove("success");
}

// Fallback hash for non-secure contexts where crypto.subtle is unavailable (e.g. some file:// setups)
function cyrb53(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}
async function passwordHash(password, salt, forceFallback = false) {
    const text = salt + ":" + password;
    if (!forceFallback && window.crypto?.subtle) {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
    }
    return "f:" + cyrb53(text);
}
const newSalt = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());

function passwordStrength(p) {
    let s = 0;
    if (p.length >= 8) s++;
    if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
    if (/\d/.test(p)) s++;
    if (/[^A-Za-z0-9]/.test(p) || p.length >= 12) s++;
    return p ? Math.max(1, s) : 0;
}
authPassword.addEventListener("input", () => {
    const lvl = passwordStrength(authPassword.value);
    const box = $("#strength");
    box.dataset.level = lvl;
    $("#strengthLabel").textContent = ["", "Weak", "Fair", "Good", "Strong"][lvl];
});
$("#togglePassword").addEventListener("click", () => {
    const show = authPassword.type === "password";
    authPassword.type = show ? "text" : "password";
    $("#togglePassword").setAttribute("aria-label", show ? "Hide password" : "Show password");
    $("#togglePassword").textContent = show ? "🙈" : "👁";
});

function showApp(email, remember = true) {
    const acct = readAccounts()[email];
    state.user = { email, name: acct?.name || email.split("@")[0] };
    document.body.classList.remove("auth-required");
    authScreen.style.display = "none";
    $("#signedInLabel").textContent = state.user.name;
    $("#avatar").textContent = state.user.name.charAt(0) || "?";
    if (remember) { store.set("ff-session", email); store.sDel("flavorForgeSession"); }
    else { store.sSet("flavorForgeSession", email); store.del("ff-session"); }
    loadState(email === DEMO.email);
    ui.showAll = false;
    refreshAll();
    window.scrollTo(0, 0);
    countUp();
    onScroll();
}

function showLogin() {
    saveState();
    state.user = null;
    if (modal.id) closeRecipe();
    if (cook.rec) exitCook();
    closeCart();
    document.body.classList.add("auth-required");
    authScreen.style.display = "";
    store.del("ff-session"); store.sDel("flavorForgeSession");
    authForm.reset();
    $("#strength").dataset.level = 0; $("#strengthLabel").textContent = "";
    setAuthMode("login");
    window.scrollTo(0, 0);
}

$("#loginTab").addEventListener("click", () => setAuthMode("login"));
$("#signupTab").addEventListener("click", () => setAuthMode("signup"));

authForm.addEventListener("submit", async event => {
    event.preventDefault();
    authMessage.textContent = "";
    const email = authEmail.value.trim().toLowerCase();
    const password = authPassword.value;
    const remember = $("#rememberMe").checked;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return authError("Please enter a valid email address.");
    if (password.length < 8) return authError("Password must be at least 8 characters.");
    if (authMode === "signup" && !authName.value.trim()) return authError("Please tell us your name.");

    const submit = $("#authSubmit");
    submit.disabled = true;
    try {
        const accounts = readAccounts();
        const create = async name => {
            const salt = newSalt();
            accounts[email] = { name, salt, passwordHash: await passwordHash(password, salt) };
            writeAccounts(accounts);
        };

        if (authMode === "signup") {
            if (accounts[email]) return authError("An account with this email already exists. Please log in.");
            await create(authName.value.trim());
            authOk("Account created! Signing you in…");
            setTimeout(() => showApp(email, remember), 450);
            return;
        }
        if (!accounts[email]) {
            await create(titleCase(email.split("@")[0].replace(/[._-]+/g, " ")));
            authOk("No account was found, so we created one and signed you in.");
            setTimeout(() => showApp(email, remember), 650);
            return;
        }
        const acct = accounts[email];
        const entered = await passwordHash(password, acct.salt, acct.passwordHash.startsWith("f:"));
        if (entered !== acct.passwordHash) return authError("Incorrect password. Please try again.");
        showApp(email, remember);
    } catch (error) {
        authError(error.message || "Something went wrong. Please try again.");
    } finally {
        submit.disabled = false;
    }
});

$("#demoLogin").addEventListener("click", async () => {
    try {
        const accounts = readAccounts();
        if (!accounts[DEMO.email]) {
            const salt = newSalt();
            accounts[DEMO.email] = { name: DEMO.name, salt, passwordHash: await passwordHash(DEMO.password, salt) };
            writeAccounts(accounts);
        }
        showApp(DEMO.email, $("#rememberMe").checked);
        toast("Welcome! We've stocked a demo pantry. Try ⏰ on an ingredient.", "ok", 5000);
    } catch (e) { authError("Couldn't start the demo. Please try again."); }
});

function logout() { showLogin(); toast("You've been logged out. See you soon!"); }
$("#logoutButton").addEventListener("click", logout);
$("#mobileLogout").addEventListener("click", e => { e.preventDefault(); logout(); });

/* ============================================================
   INIT
   ============================================================ */
(function init() {
    $("#ingredientList").innerHTML = [...KNOWN].sort().map(n => `<option value="${esc(titleCase(n))}">`).join("");
    renderCatTabs(); renderPresets(); syncFilterUI(); setupObservers();

    const email = store.get("ff-session") || store.sGet("flavorForgeSession");
    if (email && readAccounts()[email]) showApp(email, !!store.get("ff-session"));
    else showLogin();
})();

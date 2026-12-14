# FlavorForge | FridgeRescue

Turn the ingredients in your fridge into meals and cut food waste. Pure HTML / CSS / JavaScript, with no build step and no backend.

## Run it
Open `index.html` in a browser. Everything works offline; only the Google Fonts are loaded online and have a system-font fallback.
(Optional) `python3 -m http.server` then open http://localhost:8000

## Features
- Accounts: sign up, log in (auto-create), demo account, show/hide password, strength meter, remember me. Data is stored per account.
- Pantry: 34 ingredients in 5 categories, live filter, custom ingredients with smart matching (plurals/synonyms such as tomatoes, dahi, chole), quick-start presets, removable chips.
- Use first (⏰): flag ingredients that are about to expire, and recipes using them rank higher.
- 47 recipes ranked by % match, with Ready to cook / Just 1 missing badges, and non-matching recipes hidden.
- Filters and search: diet, under 20 min, easy, high protein, can cook now, sort (match, time, missing, protein, calories).
- Recipe details: serving scaler with fractions, have/missing ingredient list, smart substitutions for missing items, tick-off steps, nutrition, share, print.
- Cooking mode: full-screen step-by-step view, timers with alarm, read aloud, keyboard arrows, and "mark as cooked" that updates your pantry.
- Shopping list: add missing items in one tap, tick off bought items and move them to the pantry, copy list.
- My Kitchen: stats (meals cooked, ingredients used, expiring items rescued) and history.
- Dark mode, responsive and mobile menu, toasts, keyboard and screen-reader support, reduced-motion support.

## 2-minute demo script
1. Click **Try the demo account** (pre-stocked pantry).
2. In "Your pantry", tap ⏰ on Tomato and Paneer, then click **Discover My Recipes**. Recipes using them float to the top.
3. Open a recipe: change servings, read the smart substitutions, then **Add missing to list**.
4. **Start cooking mode**: run a timer, then use the arrow keys and finish with **Mark as cooked**.
5. Show **My Kitchen** stats, then toggle dark mode and shrink the window to show mobile.

Note: login is a client-side demo (salted SHA-256 hashes in localStorage). A real deployment would need a server.

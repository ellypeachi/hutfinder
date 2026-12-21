/* Which parts of Hüttenfinder are on the site.

   SHOW_TRAILS: Plan a hike (/en/hikes/), the 26 trail pages (/en/hikes/<slug>/), Plan a trip
   (/en/plan/) and its booking page (/en/plan/book/), with every link to them (the "Plan a hike"
   menu item, the trail cards and "Plan a custom trail" on hut pages, the sitemap). Elly took them
   down on 21 Dec 2026: there's a lot to resolve before they go live again (see CLAUDE.md, "Trails:
   taken down"). Their code and data (data/trails.json, data/trail_geo.json, data/hut_links.json,
   src/trailpage.js, planpage.js, hikespage.js, bookpage.js) all stay: true brings them back. */
export const SHOW_TRAILS = false

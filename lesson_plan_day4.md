# Day 4 Lesson Plan: Demo Day
## Rerank Everything — Learn to Code

**Duration:** ~90 minutes
**Materials:** presentation.html (25 slides), Chrome with extension loaded, screen share on
**Presentation:** Open `presentation.html` in Chrome, use arrow keys to navigate

---

## Block 1: Standup + Git (20 min)
**Slides 1–7**

### Opening (3 min) — Slides 1–2
- Quick standup: what did we build so far? Have collaborators name features they remember
- Celebrate progress — modes, badges, popup, SPA navigation (SPA = Single Page Application — YouTube doesn't do full page reloads when you click around, it swaps content dynamically using JavaScript, which is why we need special navigation detection), clickbait detection
- Today's agenda: merge a collaborator's work, understand the machine we're fighting, demo it live

### Git Diffs (7 min) — Slides 3–4
- **What is a diff?** A diff is the output git gives you showing exactly what changed between two versions of a file. It's a line-by-line comparison.
  - Red lines (prefixed with `-`) = removed
  - Green lines (prefixed with `+`) = added
  - White/plain lines = unchanged context lines git includes so you can see WHERE the change happened
- Show it live in terminal:
  ```
  git diff main...tejasunku-dom-extraction-reorder
  ```
- Walk through the output line by line. Point at the `@@` markers — these tell you the line numbers in the file where the change starts. The format is `@@ -oldStart,oldCount +newStart,newCount @@`. You don't need to memorize this, just know that `@@` = "here's where the next change is."
- The `...` (three dots) syntax means "show me everything that changed on this branch since it split off from main." Two dots (`..`) means something different — three dots is what you want for comparing branches.
- Ask: "What did the collaborator change?" Let them read the diff and figure it out. The branch added enhanced DOM extraction — meaning better CSS selectors to find video titles, channels, and thumbnails inside YouTube's page structure. DOM = Document Object Model, the tree of HTML elements that makes up a webpage.

### Merging + Conflicts (10 min) — Slides 5–7
- Use slide 5's branch diagram to explain visually
- **What is a branch?** A branch is a separate copy of the codebase where you can make changes without affecting the main version. Think of it like a Google Doc where someone makes a copy, edits it, and then you combine the changes back later.
- **What is merging?** Merging is combining changes from one branch into another. Git reads both versions and figures out how to stitch them together.
- **Key concept:** Two people working on separate files = easy merge (git just takes both sets of changes). Same lines in the same file = conflict (git can't decide which version to keep, so it asks you).
- Show the conflict markers: `<<<<<<< HEAD`, `=======`, `>>>>>>> branch-name`
  - `HEAD` = your current code (the branch you're ON right now)
  - `=======` = the divider between the two versions
  - `>>>>>>> branch-name` = the incoming code from the branch you're merging IN
- Walk through resolving: you pick which version (or combine both), delete all the marker lines (`<<<<`, `====`, `>>>>`), save the file, then `git add` and `git commit`
- **Live demo (if time):**
  ```
  git checkout main
  git merge tejasunku-dom-extraction-reorder
  ```
  If there's a conflict, resolve it together on screen share. If clean merge, show `git log --oneline --graph` — this prints a visual tree of commits so you can see the branch and merge point.
- **Discussion prompt:** "Why is it important that git makes you deal with conflicts instead of just picking one version automatically?"

---

## Block 2: How YouTube Actually Works (25 min)
**Slides 8–14**

### Upload Pipeline (5 min) — Slides 8–9
- Walk through what happens when a creator uploads a video — it's not just "file goes to server"
- **Ingest servers** receive the raw file. Then **transcoding** begins — this means converting the video into many different formats.
- Key fact: every video becomes 30+ files. Why? Because YouTube needs different combinations of:
  - **Resolution:** 144p, 240p, 360p, 480p, 720p, 1080p, 1440p, 4K
  - **Codec:** The compression algorithm used. H.264 (older, works everywhere), VP9 (Google's own, better compression), AV1 (newest, best quality per byte but needs newer hardware to decode)
  - **Bitrate:** How much data per second — higher = better quality but more bandwidth
- A single 10-minute 4K video = ~2 GB of transcoded variants stored on Google's servers
- Then it goes to **CDN** (Content Delivery Network) — a network of servers spread around the world that cache copies of popular content close to viewers. When you watch a video in New York, you're not streaming from a data center in Oklahoma — you're getting it from a CDN edge server nearby, maybe even in your city.
- Ask: "Why does YouTube need so many versions of the same video?" (answer: someone on a phone with 3G needs 240p, someone on a 4K TV with fiber needs 4K — same video, totally different files)

### The Scale (5 min) — Slide 10
- Read each stat out loud. Let the numbers land. Pause between them.
- 500+ hours of video uploaded every MINUTE. That's 30,000 hours every hour. 720,000 hours every day.
- 1 billion hours watched every DAY. That's more than Netflix, Disney+, and every other streaming service combined.
- ~38 data centers globally. These are massive warehouse-sized buildings filled with servers.
- 1-3 exabytes of estimated total storage. An exabyte is 1 billion gigabytes. Your laptop probably has 256 GB or 512 GB. YouTube stores roughly 2-6 MILLION times that.
- $31.5 billion in ad revenue (2023). That's just YouTube's cut — the actual ad spend is higher.
- Ask: "How much of that $31.5B do you think creators see?" (about 55% — YouTube keeps 45% for running the infrastructure and profit)

### Data Centers (5 min) — Slide 11
- **Hierarchy:** Data Center → Cluster (group of racks) → Rack (metal shelf holding servers) → Server (individual computer) → GPU/CPU/SSD (the actual chips doing work)
- **TPU** = Tensor Processing Unit. Google's custom-designed chip specifically built to run machine learning models (like the recommendation algorithm). Most companies buy GPUs from Nvidia — Google said "we'll build our own." Thousands of these per data center.
- **Cooling:** Servers generate massive heat. Data centers use more water for cooling than some small cities. **PUE** = Power Usage Effectiveness — a ratio measuring energy efficiency. A PUE of 1.1 means for every 1 watt of computing power, an additional 0.1 watts goes just to keeping the building cool. Google claims ~1.1 PUE which is industry-leading, but the absolute numbers are still enormous.
- **Networking:** Google owns actual undersea fiber optic cables connecting continents. When your video request leaves your browser, it enters Google's private backbone network — separate from the public internet — and routes to the nearest edge cache. Google doesn't rely on Comcast or AT&T for the core network.
- **Redundancy:** Every piece of data is stored across multiple data centers in different geographic regions. If an entire data center goes offline (fire, earthquake, power failure), your videos still play from another copy elsewhere. This happened with OVH (a French hosting company) in 2021 — their data center literally burned down and clients lost everything. Google's architecture means that can't happen to YouTube.
- **Discussion:** "What does it mean that one company owns the cables, the chips, the data centers, AND the algorithm that decides what you watch?"

### Recommendation Engine (5 min) — Slide 12
- Walk through the pipeline: your watch history → neural network (billions of parameters — a parameter is a single number the AI learned during training, billions of them working together) → candidate generation (narrows from millions of videos to a few hundred possibilities) → ranking (scores those candidates and picks the final order) → your feed
- **The one metric:** YouTube's algorithm optimizes for **watch time**. Not quality. Not education. Not your wellbeing. Not even clicks — they moved away from click optimization years ago because clickbait got clicks but people left quickly. Watch time = you stay longer = more ad impressions = more revenue.
- "This is literally what our extension is designed to override. Their algorithm scores videos by predicted watch time. Our extension scores videos by YOUR keywords and rules."

### Platform Economics (5 min) — Slides 13–14
- **Who pays for all this?** Advertisers pay Google to show ads. Google takes ~45% of ad revenue as their cut. Creators get ~55%. Viewers pay with their attention — the "free" service is funded by selling your eyeballs to advertisers.
- **The moat:** In business, a "moat" is what protects a company from competition (like a castle moat). YouTube's moat is infrastructure. No startup can build 38 data centers, lay undersea cables, and attract a billion daily users. The infrastructure cost IS the monopoly. That's why there's no real YouTube competitor — not because nobody's tried, but because the upfront cost is billions of dollars.
- Slide 14 — the tension we live in:
  - **Reality:** We build ON their platform, using their DOM (Document Object Model — the HTML structure of their webpage). They can change their page layout anytime and break all our CSS selectors. We have zero leverage.
  - **Our advantage:** Browser extensions run on YOUR machine. No API key needed (an API key is a password you get from a company to use their services — we don't need one because we're reading the page directly). No rate limits (limits on how often you can make requests — doesn't apply because we're not making requests, we're reading what's already loaded). Can't be revoked by a platform policy change (Google can't remotely disable your locally-installed extension).
- **Key quote from slide:** "The extension is a form of digital self-defense"
- Keep it factual. The numbers speak for themselves. Don't need to editorialize — just present the economics and let collaborators draw their own conclusions.

---

## Block 3: Live Demo (20 min)
**Slides 15–19**

### Setup (2 min) — Slides 15–16
- Open YouTube in Chrome with the extension loaded
- Open DevTools console — press F12, or right-click → Inspect → Console tab. This is where our extension prints its log messages. Share your screen so everyone can see.
- Show the log output: scraped count (how many video cards it found), boosted count (how many got a positive score), hidden count (how many were blocked), top boosted titles (which videos scored highest and why)

### Mode Switching Demo (8 min) — Slide 17
- Start in **Off mode** — this is vanilla YouTube, their algorithm's feed unmodified. Note what's on screen.
- Click the extension icon in the toolbar to open the popup. Switch to **Tech mode** — watch the feed reorganize live. Read the console output: you'll see `[Rerank] Scraped X video cards`, then `[Rerank] Done: X cards | Y boosted, Z penalized, W hidden`.
- Switch to **Growth mode** — different keywords in the boost/block lists, different results. Same videos on the page, completely different order.
- Switch to **Music mode** — shows how the same feed looks completely different depending on what you prioritize
- **Ask collaborators:** "What changed? Same videos, different order. Why does order matter?"
- "YouTube decides the order for you based on what keeps you watching longest. We decide based on what we actually want to see. The order IS the algorithm — it's not about what videos exist, it's about which ones are shown first."

### Score Badges + Popup (5 min) — Slides 18–19
- Point at the score badges on thumbnails — small colored numbers overlaid on each video's thumbnail image. Green = positive score (boosted), red = negative score (penalized).
- Open the popup — show live stats updating. The popup communicates with the content script through `chrome.storage.local` — this is a key-value store (like a tiny database) built into Chrome that extensions can read and write to. When the popup writes a new mode, the content script detects the change and re-runs the pipeline.
- Click "What was hidden?" — show the hidden list and WHY each video was hidden (blocked keyword match, blocked channel, clickbait score too high)
- Add a custom keyword (like a collaborator's favorite topic) — watch the pipeline re-run live. This triggers `forceReprocess = true` which clears all caches and re-scores everything from scratch.
- Expand Custom Keywords section — show blocked/boosted keywords and channels text areas

### Under the Hood (5 min)
- Walk through the console logs step by step
- "Every video gets scraped (found in the DOM and its data extracted), scored (keywords matched, penalties applied), sorted (highest scores first), and re-rendered (DOM nodes physically moved). On YOUR machine. In under a second."
- Show how changing a setting in the popup immediately triggers the pipeline — the content script listens for `chrome.storage.onChanged` events (an event listener that fires whenever any value in the storage changes)

---

## Block 4: Architecture Review + Wrap-up (20 min)
**Slides 20–25**

### The Pipeline (5 min) — Slide 21
- Four functions — that's the whole engine:
  1. **`scrapeVideoData()`** — Finds every video card element on the page using CSS selectors (patterns that match HTML elements, like `ytd-rich-item-renderer` which is YouTube's custom HTML tag for a video card on the homepage). Extracts title, channel name, thumbnail URL, and video ID from each card.
  2. **`filterCards()`** — Checks each video against BLOCK_RULES (keywords that should hide a video) and runs clickbait detection (checks for ALL CAPS titles, excessive punctuation like "!!!", and known clickbait phrases like "you won't believe")
  3. **`rerankCards()`** — Scores each video using BOOST_RULES (keywords that add points) and penalty rules (things that subtract points). Adds up all the scores. Sorts the array by score, highest first.
  4. **`reorderVideos()`** — Takes the sorted array and physically moves the DOM nodes using `appendChild()`. This is the magic — we're not creating new elements, we're taking YouTube's existing video cards and moving them to a new position in the page. Also adds score badges and hides blocked cards with `display: none`.
- **Triggered by three things:**
  - **MutationObserver** — A browser API (Application Programming Interface — a set of built-in functions the browser gives you) that watches a part of the page and fires a callback function whenever the DOM changes. When YouTube lazy-loads new videos as you scroll, the observer detects the new cards and triggers the pipeline.
  - **SPA navigation events** — YouTube fires custom events called `yt-navigate-finish` and `yt-page-data-updated` when you click between pages. SPA = Single Page Application — YouTube doesn't do traditional page loads, it swaps content with JavaScript. We listen for these events to know when to re-scrape.
  - **Settings changes** — When you change the mode or keywords in the popup, `chrome.storage.onChanged` fires in the content script and triggers a full reprocess.

### Tech Stack (5 min) — Slide 22
- **Manifest V3** — The current version of Chrome's extension format. Manifest is a JSON file (`manifest.json`) that tells Chrome what your extension does, what permissions it needs, and what scripts to run. V3 replaced V2 in 2023 with stricter security rules.
- **Vanilla JS** — Plain JavaScript with no frameworks. No React, no Vue, no build step. You can read `content.js` top to bottom and understand everything. Ask: "Why vanilla JS instead of React?" (no build step needed, no node_modules folder, can read every line, simpler to understand and modify, and for a content script injected into someone else's page you want minimal overhead)
- **chrome.storage.local** — Chrome's built-in key-value store for extensions. The popup writes settings here, the content script reads them. It persists across browser restarts. Different from localStorage because it's accessible from any part of the extension (popup, content script, background worker).
- **MutationObserver pattern** — The core technique for extensions that modify third-party pages. You can't control when YouTube adds new content to the page, so you set up an observer that watches for changes and reacts. This is how we handle infinite scroll — YouTube loads 20 more videos, observer fires, pipeline processes the new batch.

### What You Learned (5 min) — Slide 23
- Go through both columns — technical skills AND bigger picture
- **Technical:** JavaScript (functions, arrays, objects, DOM APIs), Chrome Extension APIs (storage, messaging, content scripts, service workers), DOM manipulation (querySelector, MutationObserver, appendChild), Git (branches, commits, diffs, merges, PRs — PR = Pull Request, a way to propose changes and get code review before merging), CSS injection (adding our own styles to a page we don't own)
- **Bigger picture:** Data center infrastructure, platform economics (who profits, who pays, what the moat is), recommendation algorithms (optimized for engagement/watch time, not user wellbeing), SDLC (Software Development Life Cycle — the process of planning, building, testing, and deploying software; we did this with sprints, standups, and roles), Section 230 (the US law that says platforms aren't legally responsible for user-generated content — this is why YouTube can host anything without being sued for it, but also why they have little incentive to curate quality)
- "Four days. You went from zero to a working browser extension that modifies one of the biggest platforms on the internet."

### Call to Action + Close (5 min) — Slides 24–25
- Fork the repo. ("Fork" = make your own copy on GitHub that you control. You can change anything without affecting the original.)
- Break things. Change selectors. Add features. See what happens when YouTube updates their layout — and fix it.
- Share it — install it on a friend's browser, explain what it does and why it matters
- "You don't need permission to modify the software you use."
- Final slide: the four function calls. Your feed, your rules.

---

## Buffer / Discussion Time (5 min)

If extra time remains:
- **Q&A:** What would you add to the extension? What modes would you create?
- **Reflection:** "What surprised you most this week?"
- **Challenge:** "Go home and add one custom keyword or one new mode. See what happens."

---

## Instructor Notes

- **Virtual class:** All demos via screen share. Use the presentation slides for visuals instead of a whiteboard. When showing terminal commands, zoom in or increase font size so everyone can read.
- **Tone on the political stuff:** factual, not preachy. Present the numbers ($31.5B revenue, 55% creator share, infrastructure monopoly) and let collaborators connect the dots. If a collaborator pushes back, that's good — the point is to think critically, not agree.
- **If the extension has bugs during demo:** That's real. Software breaks. Open the console, show the error, talk about debugging. More valuable than a perfect demo.
- **The collaborator's branch:** The tejasunku-dom-extraction-reorder branch enhanced DOM extraction and video reordering in content.js. Use it as a teaching moment for `git diff` and `git merge`.
- **Time management:** Block 2 (YouTube infrastructure) tends to generate the most discussion. If running long, trim the demo section — collaborators can explore the extension on their own. The infrastructure conversation is harder to replicate independently.
- **Acronym cheat sheet:** SPA (Single Page Application), DOM (Document Object Model), CDN (Content Delivery Network), API (Application Programming Interface), TPU (Tensor Processing Unit), PUE (Power Usage Effectiveness), SDLC (Software Development Life Cycle), PR (Pull Request), CSS (Cascading Style Sheets), JSON (JavaScript Object Notation)

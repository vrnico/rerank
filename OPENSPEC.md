# OpenSpec: Rerank Everything

## 1. Product Overview

**Rerank Everything** is a Chrome/Chromium browser extension that gives users control over their YouTube feed by scraping video metadata from the DOM, filtering out unwanted content, scoring remaining videos by user-defined rules, and physically reordering the feed to surface quality content first.

**Philosophy:** Once content loads in your browser, it belongs to you. No APIs, no accounts, no external dependencies. Pure client-side autonomy.

**Target:** YouTube homepage, search results, sidebar recommendations, Shorts shelf, and playlist views.

---

## 2. Architecture

```
extension/
├── manifest.json              # Manifest V3 config
├── content.js                 # Core pipeline (runs on youtube.com)
├── styles.css                 # Visual feedback (hide/boost/active)
├── background.js              # [NEW] Service worker for badge updates
├── popup/
│   ├── popup.html             # Extension popup UI
│   ├── popup.css              # Dark theme styling
│   └── popup.js               # Toggle + stats + settings logic
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

### Pipeline (content.js)

```
MutationObserver (1500ms debounce)
    │
    ▼
┌──────────────────────────────────────────────┐
│  1. SCRAPE                                   │
│     - Query 18+ video card selectors         │
│     - Extract: title, channel, videoId,      │
│       viewCount, thumbnailSrc, channelLogo   │
│     - Deduplicate by videoId                 │
│     - Cap at MAX_CARDS (default 25)          │
├──────────────────────────────────────────────┤
│  2. FILTER                                   │
│     - Block by keyword (substring match)     │
│     - Block by channel name                  │
│     - Block by pattern (ALL CAPS, clickbait) │
│     - Mark matching cards as visible: false  │
├──────────────────────────────────────────────┤
│  3. SCORE & RANK                             │
│     - Boost keyword match: +10 pts           │
│     - Boost channel match: +20 pts           │
│     - [NEW] View count scoring               │
│     - [NEW] Clickbait penalty scoring        │
│     - Sort by score descending               │
├──────────────────────────────────────────────┤
│  4. REORDER & RENDER                         │
│     - Group cards by parent container        │
│     - appendChild() to physically reorder    │
│     - Apply CSS classes for visual feedback   │
│     - Save stats to chrome.storage.local     │
│     - Optionally stop infinite scroll        │
└──────────────────────────────────────────────┘
```

---

## 3. Feature Specifications

### 3.1 Scraper (DONE - Teja's branch)
- **18 video card selectors** covering all YouTube layouts (homepage grid, search results, sidebar, Shorts, playlists, movies, radio)
- **Fallback selector chains** for each data point (title: 9 selectors, channel: 8, thumbnail: 6, link: 6)
- **Video ID extraction** from `/watch?v=` and `/shorts/` URLs
- **Deduplication** via `Set()` tracking seen videoIds
- **MAX_CARDS cap** (default 25) to limit memory/processing

### 3.2 Filter Engine
- **Blocked keywords** - case-insensitive substring match against title
- **Blocked channels** - case-insensitive match against channel name
- **[NEW] Pattern-based filters:**
  - ALL CAPS title detection (>60% uppercase letters)
  - Excessive punctuation (3+ consecutive `!` or `?`)
  - Clickbait phrases ("you won't believe", "gone wrong", "shocking")
  - Short title with question mark (classic clickbait pattern)

### 3.3 Scoring Engine
- **Boosted keywords** - +10 points per match in title
- **Boosted channels** - +20 points per match
- **[NEW] Clickbait penalty** - negative score for detected patterns
- **[NEW] View count factor** - optional mild boost for engagement signal
- All weights configurable via popup settings

### 3.4 DOM Reorder (DONE - Teja's branch)
- Groups cards by parent container (handles different YouTube layouts)
- Physically moves DOM elements via `appendChild()`
- Visible cards sorted by score first, hidden cards pushed to end
- Container-aware: works across `ytd-rich-grid-renderer`, `ytd-item-section-renderer`, etc.

### 3.5 Infinite Scroll Control (DONE - Teja's branch)
- `STOP_LOADING_AFTER_MAX` flag stops YouTube from loading more videos
- Removes continuation sentinel elements that trigger lazy loading
- Resume function to re-enable scrolling

### 3.6 Popup UI
- **Toggle:** Enable/disable extension (persisted via chrome.storage)
- **Stats:** Hidden count, boosted count (live from current page)
- **[NEW] Settings panel:**
  - Textarea for blocked keywords (one per line)
  - Textarea for boosted keywords (one per line)
  - Textarea for blocked channels (one per line)
  - Textarea for boosted channels (one per line)
  - Save button that writes to chrome.storage.local
  - Reset to defaults button

### 3.7 Visual Feedback
- **Active indicator:** Background color change when extension is running (#7ec6ed light blue)
- **Hidden videos:** `display: none` via `.rerank-hidden`
- **Boosted videos:** Green outline (`#4caf50`) via `.rerank-boosted`
- **[NEW] Extension badge:** Show hidden count as badge text on toolbar icon

### 3.8 Console Testing Interface (DONE - Teja's branch)
- `rt.shuffle()` / `rt.reverse()` / `rt.reset()` - reorder commands
- `rt.boostChannel(name)` / `rt.boostKeyword(word)` - live boost
- `rt.hideKeyword(word)` - live filter
- `rt.list()` / `rt.status()` - inspection
- `rt.stopLoading()` / `rt.resumeLoading()` - scroll control
- `rt.help()` - shows all commands

---

## 4. Data Model

### Video Card Object
```javascript
{
  dom: {
    card: Element,           // The video card DOM element
    thumbnailImg: Element,   // Thumbnail <img>
    thumbnailContainer: Element,
    titleEl: Element,        // Title text element
    channelLogo: Element,    // Channel avatar <img>
    linkEl: Element          // <a> to /watch?v= or /shorts/
  },
  data: {
    title: String,
    channelName: String,
    thumbnailSrc: String,
    channelLogoSrc: String,
    videoId: String,         // 11-char YouTube video ID
    viewCount: String        // Raw view count text
  },
  visible: Boolean,          // false = filtered out
  score: Number,             // Ranking score
  originalIndex: Number      // Position before reorder
}
```

### Storage Schema (chrome.storage.local)
```javascript
{
  enabled: Boolean,          // Extension on/off (default: true)
  hiddenCount: Number,       // Videos hidden on current page
  boostedCount: Number,      // Videos boosted on current page
  blockedKeywords: String[], // User's blocked keywords
  boostedKeywords: String[], // User's boosted keywords
  blockedChannels: String[], // User's blocked channels
  boostedChannels: String[]  // User's boosted channels
}
```

---

## 5. Permissions (Manifest V3)

| Permission | Why |
|-----------|-----|
| `storage` | Persist user settings and stats |
| Content script on `*://www.youtube.com/*` | Run pipeline on YouTube pages |
| No host permissions | No external network access needed |
| No `activeTab` | Not needed - content script auto-injects |

---

## 6. What's Done vs. What's Left

### DONE (across branches)
- [x] Manifest V3 extension structure
- [x] Basic popup with toggle and stats
- [x] Dark theme popup styling
- [x] Content script with 4-stage pipeline
- [x] 18-selector scraper with fallback chains (Teja)
- [x] Video ID deduplication (Teja)
- [x] MAX_CARDS cap (Teja)
- [x] DOM reordering by container (Teja)
- [x] Infinite scroll control (Teja)
- [x] Console testing interface (Teja)
- [x] DEBUG flag for logging (Teja)
- [x] Visual feedback CSS (hidden/boosted/active)

### TODO (this session)
- [ ] Merge Teja's branch into main
- [ ] Add settings UI to popup (blocked/boosted keywords & channels)
- [ ] Wire settings UI to chrome.storage.local
- [ ] Load user settings in content.js pipeline
- [ ] Add pattern-based filters (ALL CAPS, clickbait detection)
- [ ] Add clickbait penalty scoring
- [ ] Add background.js for badge count updates
- [ ] Add default keyword/channel lists as starting points
- [ ] Polish styles (background color finalized, badge styling)
- [ ] End-to-end testing on YouTube
- [ ] Update README with install instructions

---

## 7. Non-Goals (Out of Scope)

- No external API calls or ML models
- No user accounts or cloud sync
- No cross-browser support (Chrome/Chromium only)
- No Firefox/Safari ports (future work)
- No video content analysis (thumbnail/audio)
- No social features or shared rule sets (future work)

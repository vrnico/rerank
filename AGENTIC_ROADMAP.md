# Agentic Roadmap: Finish Rerank Everything in 2 Hours

## Strategy

We use **parallel Claude Code agents** to work on independent parts of the extension simultaneously, then converge for integration and testing. The work is organized into 3 phases:

```
Phase 1: MERGE & FOUNDATION (20 min)
  └── Sequential - must complete before Phase 2

Phase 2: PARALLEL BUILD (60 min)
  ├── Agent A: Settings UI + Storage Wiring
  ├── Agent B: Smart Filters + Scoring Engine
  └── Agent C: Polish + Background Service Worker

Phase 3: INTEGRATION & TEST (40 min)
  └── Sequential - merge agent work, test end-to-end
```

---

## Phase 1: Merge & Foundation (20 min)

**Goal:** Get a single clean branch with Teja's work + fix-bg-color merged, ready for parallel work.

### Step 1.1 - Create integration branch
```bash
git checkout main
git checkout -b integration
git merge tejasunku-dom-extraction-reorder   # Teja's DOM extraction + reorder
git merge fix-bg-color                        # Background color fix
# Resolve any conflicts in content.js (Teja's version wins for logic, fix-bg-color wins for CSS color)
```

### Step 1.2 - Verify extension loads
- Load extension in Chrome via `chrome://extensions` > Load Unpacked
- Navigate to youtube.com
- Confirm console logs show `[Rerank Everything]` messages
- Confirm background color change is visible
- Confirm videos are being scraped (check `rt.list()` in console)

### Step 1.3 - Create working branches for each agent
```bash
git checkout integration
git checkout -b agent-a/settings-ui
git checkout integration
git checkout -b agent-b/smart-filters
git checkout integration
git checkout -b agent-c/polish-badge
```

---

## Phase 2: Parallel Build (60 min)

### Agent A: Settings UI + Storage Wiring

**Branch:** `agent-a/settings-ui`
**Files touched:** `popup/popup.html`, `popup/popup.css`, `popup/popup.js`, `content.js`

**Tasks:**

1. **Expand popup.html with settings panel**
   - Add collapsible "Settings" section below stats
   - Add 4 labeled `<textarea>` fields:
     - "Blocked Keywords" (placeholder: "one per line")
     - "Boosted Keywords"
     - "Blocked Channels"
     - "Boosted Channels"
   - Add "Save Settings" button
   - Add "Reset to Defaults" button

2. **Style the settings panel (popup.css)**
   - Textareas: dark background (#16213e), light text, monospace font
   - Save button: green (#4caf50) with hover state
   - Reset button: subtle gray with hover state
   - Smooth expand/collapse animation for settings section

3. **Wire storage logic (popup.js)**
   - On popup open: load all 4 arrays from `chrome.storage.local` and populate textareas
   - On Save click: parse textareas (split by newline, trim, filter empty), save to storage
   - On Reset click: clear storage keys, reset textareas to defaults
   - Show brief "Saved!" confirmation feedback

4. **Load settings in content.js**
   - At pipeline start, read `blockedKeywords`, `boostedKeywords`, `blockedChannels`, `boostedChannels` from `chrome.storage.local`
   - Replace hardcoded arrays with storage values
   - Fall back to defaults if storage is empty
   - Listen for storage changes to re-run pipeline when user saves settings

**Default values to ship with:**
```javascript
const DEFAULT_BLOCKED_KEYWORDS = [
  "prank", "gone wrong", "you won't believe",
  "shocking", "clickbait", "NOT CLICKBAIT"
];
const DEFAULT_BOOSTED_KEYWORDS = [
  "tutorial", "explained", "how to",
  "documentary", "educational", "deep dive"
];
const DEFAULT_BLOCKED_CHANNELS = [];
const DEFAULT_BOOSTED_CHANNELS = [];
```

---

### Agent B: Smart Filters + Scoring Engine

**Branch:** `agent-b/smart-filters`
**Files touched:** `content.js`

**Tasks:**

1. **Add pattern-based filter functions**
   ```javascript
   function isAllCaps(title) {
     const letters = title.replace(/[^a-zA-Z]/g, '');
     if (letters.length < 5) return false;
     const upperCount = (title.match(/[A-Z]/g) || []).length;
     return upperCount / letters.length > 0.6;
   }

   function hasExcessivePunctuation(title) {
     return /[!?]{3,}/.test(title) || /\.{4,}/.test(title);
   }

   function hasClickbaitPhrases(title) {
     const phrases = [
       "you won't believe", "gone wrong", "gone sexual",
       "not clickbait", "shocking", "insane", "destroyed",
       "exposed", "caught on camera", "emotional",
       "must watch", "life hack"
     ];
     const lower = title.toLowerCase();
     return phrases.some(p => lower.includes(p));
   }
   ```

2. **Integrate pattern filters into filterCards()**
   - Add a `patternFiltersEnabled` flag (default: true)
   - Run pattern checks alongside keyword/channel checks
   - Log which pattern triggered the filter (for debugging)

3. **Enhance scoring engine in rerankCards()**
   - Clickbait penalty: -15 for ALL CAPS, -10 for excessive punctuation, -10 for clickbait phrases
   - These stack (a video can get multiple penalties)
   - Ensure score never goes below -50 (floor)

4. **Add score breakdown to card data**
   ```javascript
   card.scoreBreakdown = {
     keywordBoosts: [],      // which keywords matched
     channelBoost: false,    // channel match
     clickbaitPenalties: [], // which patterns triggered
     totalScore: 0
   };
   ```

5. **Expose scoring in console testing interface**
   - `rt.scores()` - show all videos with their score breakdowns
   - `rt.whyHidden(index)` - explain why a specific video was hidden
   - `rt.whyBoosted(index)` - explain why a specific video was boosted

---

### Agent C: Polish + Background Service Worker

**Branch:** `agent-c/polish-badge`
**Files touched:** `styles.css`, `manifest.json`, `background.js` (new), `content.js`

**Tasks:**

1. **Create background.js service worker**
   ```javascript
   // Listen for stats updates from content script
   chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
     if (msg.type === 'updateBadge') {
       const count = msg.hiddenCount || 0;
       chrome.action.setBadgeText({
         text: count > 0 ? String(count) : '',
         tabId: sender.tab.id
       });
       chrome.action.setBadgeBackgroundColor({
         color: '#4caf50',
         tabId: sender.tab.id
       });
     }
   });

   // Clear badge when extension is disabled
   chrome.runtime.onMessage.addListener((msg, sender) => {
     if (msg.type === 'extensionDisabled') {
       chrome.action.setBadgeText({ text: '', tabId: sender.tab.id });
     }
   });
   ```

2. **Update manifest.json**
   - Add `"background": { "service_worker": "background.js" }`
   - Ensure permissions are correct

3. **Send badge updates from content.js**
   - After `applyChanges()`, send message to background:
     ```javascript
     chrome.runtime.sendMessage({
       type: 'updateBadge',
       hiddenCount: stats.hidden
     });
     ```

4. **Polish styles.css**
   - Keep the light blue (#7ec6ed) as active background
   - Add subtle transition for background color change
   - Add `.rerank-penalized` class for clickbait-penalized videos (subtle red-ish outline or opacity reduction)
   - Ensure boosted outline doesn't clash with YouTube's own hover states

5. **Add a "Rerank active" footer watermark (optional)**
   - Small fixed-position indicator at bottom-right: "Rerank active - X filtered"
   - Subtle, non-intrusive, dismissible

---

## Phase 3: Integration & Test (40 min)

### Step 3.1 - Merge agent branches (10 min)
```bash
git checkout integration
git merge agent-a/settings-ui
git merge agent-b/smart-filters      # May need conflict resolution in content.js
git merge agent-c/polish-badge       # May need conflict resolution in content.js + manifest
```

Conflict resolution strategy:
- **content.js conflicts:** Each agent touches different sections. Agent A modifies the top (config loading) and pipeline start. Agent B modifies filter/score functions. Agent C adds a message send at the end. Merge by section.
- **manifest.json conflicts:** Agent C is the only one touching it. Should merge clean.
- **popup/ conflicts:** Only Agent A touches popup. Should merge clean.

### Step 3.2 - Integration testing (15 min)

**Test matrix:**

| Test | Expected Result |
|------|----------------|
| Load extension in Chrome | No errors in console |
| Navigate to youtube.com | Background turns light blue |
| Check console for scrape logs | Shows "[Rerank] Found X videos" |
| Run `rt.list()` in console | Lists 25 video cards with metadata |
| Run `rt.status()` | Shows hidden/boosted counts |
| Open popup | Stats display correctly |
| Toggle extension off | Blue background disappears, all videos visible |
| Toggle extension on | Pipeline re-runs, videos filtered |
| Open popup settings | 4 textareas with default values |
| Add "music" to blocked keywords, save | Music videos disappear on refresh |
| Remove it, save | Music videos reappear |
| Run `rt.scores()` | Score breakdowns for all visible videos |
| Find ALL CAPS video title | Should have negative penalty score |
| Run `rt.whyHidden(0)` | Explains filter reason |
| Check toolbar icon badge | Shows number of hidden videos |
| Run `rt.shuffle()` | Videos visually reorder |
| Run `rt.reset()` | Videos return to scored order |

### Step 3.3 - Bug fixes (10 min)
- Fix any issues found during testing
- Ensure no console errors
- Verify storage persistence across page navigations

### Step 3.4 - Final commit and README update (5 min)
```bash
git checkout main
git merge integration
```

Update README.md with:
- Current feature list
- Install instructions
- How to customize (popup settings)
- Console commands reference

---

## Agent Launch Commands

When ready to start Phase 2, launch all 3 agents simultaneously. Each agent gets:
1. The full OPENSPEC.md for context
2. Their specific task list from this roadmap
3. The branch to work on
4. Instructions to commit when done

```
Agent A: "Read OPENSPEC.md and AGENTIC_ROADMAP.md. You are Agent A.
         Checkout branch agent-a/settings-ui.
         Implement the Settings UI + Storage Wiring tasks from Phase 2.
         Commit your work when done."

Agent B: "Read OPENSPEC.md and AGENTIC_ROADMAP.md. You are Agent B.
         Checkout branch agent-b/smart-filters.
         Implement the Smart Filters + Scoring Engine tasks from Phase 2.
         Commit your work when done."

Agent C: "Read OPENSPEC.md and AGENTIC_ROADMAP.md. You are Agent C.
         Checkout branch agent-c/polish-badge.
         Implement the Polish + Background Service Worker tasks from Phase 2.
         Commit your work when done."
```

---

## Timeline Summary

```
 0:00 ─── Phase 1: Merge & Foundation ────────── 0:20
           ├── Merge branches
           ├── Verify extension loads
           └── Create agent branches

 0:20 ─── Phase 2: Parallel Build ────────────── 1:20
           ├── Agent A: Settings UI (popup)
           ├── Agent B: Smart filters (content.js)
           └── Agent C: Badge + polish (background.js + styles)

 1:20 ─── Phase 3: Integration & Test ───────── 2:00
           ├── Merge agent branches
           ├── Integration testing
           ├── Bug fixes
           └── Final commit + README
```

---

## Risk Mitigation

| Risk | Mitigation |
|------|-----------|
| Merge conflicts in content.js | Each agent works on different sections; clear ownership boundaries |
| YouTube layout changes break scraper | Teja's 18-selector fallback chain is robust; test on live YouTube |
| Storage quota limits | We store tiny amounts (keyword lists); not a real risk |
| Content script timing | 1500ms debounce handles YouTube's SPA navigation |
| Agent work overlaps | Clear file ownership: A=popup/*, B=filter+score functions, C=background.js+styles |

---

## Success Criteria

At the end of 2 hours, the extension should:
1. Load cleanly on YouTube with no console errors
2. Scrape, filter, score, and physically reorder video cards
3. Have a working settings UI where users can customize keywords/channels
4. Detect and penalize clickbait patterns automatically
5. Show a badge count of hidden videos on the toolbar icon
6. Be fully testable via the `rt.*` console commands
7. Have a clean git history on main with all work merged

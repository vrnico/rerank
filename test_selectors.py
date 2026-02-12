"""
Test our extension's selectors against real YouTube DOM.
Simulates what content.js does to verify extraction works.
"""

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.chrome.service import Service
import time, json

def setup_driver():
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--disable-gpu")
    options.add_argument("--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36")
    options.binary_location = "/usr/bin/chromium-browser"
    service = Service(executable_path="/usr/bin/chromedriver")
    return webdriver.Chrome(service=service, options=options)

# These mirror what's in content.js
CARD_SELECTORS = "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-reel-item-renderer, yt-lockup-view-model"

TITLE_SELECTORS = [
    "#video-title",
    "a#video-title yt-formatted-string",
    "#movie-title",
    "a.yt-lockup-metadata-view-model__title",
    ".yt-lockup-metadata-view-model__title .yt-core-attributed-string",
    "h3.yt-lockup-metadata-view-model__heading-reset a",
    ".ShortsLockupViewModelHostMetadataTitle .yt-core-attributed-string",
    "h3 a",
    ".title",
]

CHANNEL_SELECTORS = [
    "ytd-channel-name yt-formatted-string#text",
    "ytd-channel-name #text",
    "ytd-channel-name yt-formatted-string",
    "#channel-name yt-formatted-string",
    "yt-content-metadata-view-model .yt-content-metadata-view-model__metadata-row:first-child .yt-core-attributed-string",
    "yt-lockup-metadata-view-model .yt-content-metadata-view-model__metadata-row:first-child span",
    "ytd-video-meta-block ytd-channel-name a",
    "yt-formatted-string.ytd-channel-name",
]

LINK_SELECTORS = [
    "a#thumbnail[href*='watch']",
    "a#video-title[href*='watch']",
    "a#thumbnail[href*='shorts']",
    "a.yt-lockup-view-model__content-image[href*='watch']",
    "a.yt-lockup-view-model__content-image[href*='shorts']",
    "a.yt-lockup-metadata-view-model__title[href*='watch']",
    "a[href*='watch?v=']",
    "a[href*='/shorts/']",
]

def try_selectors(card, selectors, attr="text"):
    for sel in selectors:
        try:
            el = card.find_element(By.CSS_SELECTOR, sel)
            if attr == "text":
                val = el.text.strip()
            elif attr == "href":
                val = el.get_attribute("href")
            else:
                val = el.get_attribute(attr)
            if val and len(str(val)) > 0:
                return val, sel
        except:
            continue
    return None, None

def is_ad(card):
    try:
        card.find_element(By.CSS_SELECTOR, "feed-ad-metadata-view-model")
        return True
    except:
        pass
    try:
        card.find_element(By.CSS_SELECTOR, "ad-badge-view-model")
        return True
    except:
        pass
    try:
        badges = card.find_elements(By.CSS_SELECTOR, "badge-shape")
        for badge in badges:
            if badge.text.strip().lower() == "sponsored":
                return True
    except:
        pass
    return False

def extract_video_id(card, link_href):
    # Try content-id class
    try:
        inner = card.find_element(By.CSS_SELECTOR, "div[class*='content-id-']")
        cls = inner.get_attribute("class")
        import re
        m = re.search(r'content-id-([a-zA-Z0-9_-]{11})', cls)
        if m:
            return m.group(1), "class"
    except:
        pass
    # Try href
    if link_href:
        import re
        m = re.search(r'[?&]v=([a-zA-Z0-9_-]{11})', link_href)
        if m:
            return m.group(1), "href"
        m = re.search(r'/shorts/([a-zA-Z0-9_-]{11})', link_href)
        if m:
            return m.group(1), "href"
    return None, None

def test_page(driver, url, page_name):
    print(f"\n{'='*70}")
    print(f"TESTING: {page_name}")
    print(f"URL: {url}")
    print(f"{'='*70}")

    driver.get(url)
    time.sleep(5)

    # Scroll to trigger lazy loading
    for i in range(3):
        driver.execute_script("window.scrollBy(0, 800)")
        time.sleep(0.5)
    time.sleep(2)

    cards = driver.find_elements(By.CSS_SELECTOR, CARD_SELECTORS)
    print(f"\nFound {len(cards)} total card elements")

    results = []
    ads = 0
    no_title = 0

    for i, card in enumerate(cards[:30]):
        tag = card.tag_name

        if is_ad(card):
            ads += 1
            continue

        title, title_sel = try_selectors(card, TITLE_SELECTORS, "text")
        if not title:
            no_title += 1
            continue

        channel, chan_sel = try_selectors(card, CHANNEL_SELECTORS, "text")
        link_href, link_sel = try_selectors(card, LINK_SELECTORS, "href")
        video_id, vid_src = extract_video_id(card, link_href)

        # Get parent info
        try:
            parent = card.find_element(By.XPATH, "..")
            parent_tag = parent.tag_name
            parent_id = parent.get_attribute("id") or ""
            parent_children = len(parent.find_elements(By.XPATH, "./*"))
        except:
            parent_tag = "?"
            parent_id = "?"
            parent_children = 0

        results.append({
            "tag": tag,
            "title": title[:60] if title else None,
            "title_sel": title_sel,
            "channel": channel[:30] if channel else None,
            "chan_sel": chan_sel,
            "video_id": video_id,
            "vid_src": vid_src,
            "link_sel": link_sel,
            "parent": f"{parent_tag}#{parent_id} ({parent_children} children)"
        })

    print(f"Ads skipped: {ads}")
    print(f"No title: {no_title}")
    print(f"Successfully extracted: {len(results)}")

    for i, r in enumerate(results):
        print(f"\n  [{i+1}] <{r['tag']}> parent={r['parent']}")
        print(f"      Title: {r['title']}")
        print(f"        via: {r['title_sel']}")
        print(f"      Channel: {r['channel']}")
        print(f"        via: {r['chan_sel']}")
        print(f"      VideoID: {r['video_id']} (from {r['vid_src']})")
        print(f"      Link via: {r['link_sel']}")

    return results

def main():
    driver = setup_driver()
    try:
        # Test 1: Search results (most reliable, works without login)
        r1 = test_page(driver, "https://www.youtube.com/results?search_query=javascript+tutorial+2024", "SEARCH RESULTS")

        # Test 2: Watch page sidebar
        if r1:
            # Find a video URL from search results
            video_id = r1[0]["video_id"]
            if video_id:
                r2 = test_page(driver, f"https://www.youtube.com/watch?v={video_id}", "WATCH PAGE SIDEBAR")

        # Test 3: Channel page
        test_page(driver, "https://www.youtube.com/@Fireship/videos", "CHANNEL PAGE")

        # Test 4: Homepage (may be empty without login)
        test_page(driver, "https://www.youtube.com/", "HOMEPAGE (no login)")

        print(f"\n{'='*70}")
        print("ALL TESTS COMPLETE")
        print(f"{'='*70}")

    except Exception as e:
        print(f"ERROR: {e}")
        import traceback
        traceback.print_exc()
    finally:
        driver.quit()

if __name__ == "__main__":
    main()

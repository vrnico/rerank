"""
Selenium script to inspect YouTube's actual DOM structure.
This helps us understand what selectors to use in our extension.
"""

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.chrome.options import Options
import time
import json

def setup_driver():
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1920,1080")
    options.add_argument("--disable-gpu")
    options.add_argument("--disable-software-rasterizer")
    # Use a real user agent so YouTube doesn't give us a stripped-down page
    options.add_argument("--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36")
    options.binary_location = "/usr/bin/chromium-browser"

    from selenium.webdriver.chrome.service import Service
    service = Service(executable_path="/usr/bin/chromedriver")
    driver = webdriver.Chrome(service=service, options=options)
    return driver

def dump_element_tree(element, depth=0, max_depth=6):
    """Recursively dump DOM tree structure"""
    if depth > max_depth:
        return ""

    tag = element.tag_name
    el_id = element.get_attribute("id") or ""
    classes = element.get_attribute("class") or ""
    text = ""
    try:
        direct_text = element.get_attribute("textContent") or ""
        if len(direct_text) > 0 and depth > 3:
            text = direct_text[:80].replace("\n", " ").strip()
    except:
        pass

    indent = "  " * depth
    id_str = f' id="{el_id}"' if el_id else ""
    class_str = f' class="{classes[:80]}"' if classes else ""
    text_str = f' text="{text}"' if text and depth > 3 else ""

    result = f"{indent}<{tag}{id_str}{class_str}{text_str}>\n"

    children = element.find_elements(By.XPATH, "./*")
    for child in children[:20]:  # Limit children to avoid huge output
        result += dump_element_tree(child, depth + 1, max_depth)

    return result

def inspect_youtube():
    driver = setup_driver()

    try:
        print("=" * 70)
        print("LOADING YOUTUBE HOMEPAGE")
        print("=" * 70)

        driver.get("https://www.youtube.com")
        time.sleep(5)  # Let it render

        print(f"\nPage title: {driver.title}")
        print(f"Current URL: {driver.current_url}")

        # Check if we got the real YouTube or a consent page
        page_source_len = len(driver.page_source)
        print(f"Page source length: {page_source_len}")

        # Try to dismiss cookie consent if present
        try:
            consent_btns = driver.find_elements(By.CSS_SELECTOR, "button[aria-label*='Accept'], button[aria-label*='Reject'], tp-yt-paper-button, button.yt-spec-button-shape-next")
            for btn in consent_btns:
                btn_text = btn.text.lower()
                if "accept" in btn_text or "reject" in btn_text:
                    print(f"Found consent button: '{btn.text}' — clicking...")
                    btn.click()
                    time.sleep(3)
                    break
        except Exception as e:
            print(f"No consent dialog or error: {e}")

        # Wait for video content to load
        print("\nWaiting for video content to load...")
        time.sleep(5)

        # ====================================================
        # STEP 1: What's in the page? High-level structure
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 1: HIGH-LEVEL PAGE STRUCTURE")
        print("=" * 70)

        # Check for main content area
        for selector in ["ytd-app", "ytd-browse", "ytd-two-column-browse-results-renderer",
                         "ytd-rich-grid-renderer", "#contents", "#primary", "ytd-page-manager"]:
            elements = driver.find_elements(By.CSS_SELECTOR, selector)
            if elements:
                print(f"  Found {len(elements)} x <{selector}>")
            else:
                print(f"  NOT FOUND: {selector}")

        # ====================================================
        # STEP 2: What video card elements exist?
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 2: VIDEO CARD ELEMENTS FOUND")
        print("=" * 70)

        card_selectors = [
            "ytd-rich-item-renderer",
            "ytd-video-renderer",
            "ytd-compact-video-renderer",
            "ytd-grid-video-renderer",
            "ytd-reel-item-renderer",
            "ytd-rich-grid-media",
            "yt-lockup-view-model",
            "ytd-rich-grid-row",
            "ytd-rich-section-renderer",
            "ytd-rich-shelf-renderer",
            "ytd-shelf-renderer",
            "ytd-reel-shelf-renderer",
            "ytm-shorts-lockup-view-model",
            "ytd-shorts-shelf-renderer",
        ]

        found_cards = {}
        for sel in card_selectors:
            elements = driver.find_elements(By.CSS_SELECTOR, sel)
            if elements:
                found_cards[sel] = len(elements)
                print(f"  Found {len(elements):3d} x <{sel}>")

        # ====================================================
        # STEP 3: Dump the FULL tree of the first few video cards
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 3: FULL DOM TREE OF FIRST VIDEO CARDS")
        print("=" * 70)

        # Try the most likely card types
        for card_type in ["ytd-rich-item-renderer", "ytd-video-renderer", "yt-lockup-view-model", "ytd-reel-item-renderer"]:
            cards = driver.find_elements(By.CSS_SELECTOR, card_type)
            if cards:
                print(f"\n--- First <{card_type}> (of {len(cards)}) ---")
                print(dump_element_tree(cards[0], max_depth=8))
                if len(cards) > 1:
                    print(f"\n--- Second <{card_type}> ---")
                    print(dump_element_tree(cards[1], max_depth=8))
                break

        # ====================================================
        # STEP 4: What's the parent chain for video cards?
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 4: PARENT CHAIN FOR VIDEO CARDS")
        print("=" * 70)

        for card_type in ["ytd-rich-item-renderer", "ytd-video-renderer", "yt-lockup-view-model"]:
            cards = driver.find_elements(By.CSS_SELECTOR, card_type)
            if cards:
                card = cards[0]
                print(f"\nParent chain for first <{card_type}>:")
                el = card
                depth = 0
                while el and depth < 10:
                    tag = el.tag_name
                    el_id = el.get_attribute("id") or ""
                    classes = (el.get_attribute("class") or "")[:60]
                    children_count = len(el.find_elements(By.XPATH, "./*"))
                    id_str = f'#{el_id}' if el_id else ""
                    print(f"  {'  ' * depth}{tag}{id_str} .{classes} ({children_count} children)")
                    el = el.find_element(By.XPATH, "..") if depth < 9 else None
                    depth += 1
                    try:
                        if el and el.tag_name == "html":
                            break
                    except:
                        break

        # ====================================================
        # STEP 5: Title extraction - what actually works?
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 5: TITLE EXTRACTION TESTS")
        print("=" * 70)

        title_selectors = [
            "#video-title",
            "#video-title-link",
            "h3 a#video-title",
            "#movie-title",
            ".yt-lockup-metadata-view-model-wiz__title .yt-core-attributed-string",
            ".yt-lockup-metadata-view-model__title .yt-core-attributed-string",
            "yt-formatted-string#video-title",
            "a#video-title yt-formatted-string",
            "span#video-title",
            "#title-wrapper #video-title",
            "h3.ytd-rich-grid-media a",
            "h3 a",
            "[class*='title'] a",
            "a[href*='watch'] #video-title",
            "yt-formatted-string.style-scope.ytd-rich-grid-media",
        ]

        for sel in title_selectors:
            try:
                elements = driver.find_elements(By.CSS_SELECTOR, sel)
                if elements:
                    texts = [e.text[:60] for e in elements[:3] if e.text]
                    print(f"  {sel}")
                    print(f"    Found {len(elements)} | First texts: {texts}")
            except Exception as e:
                print(f"  {sel} — ERROR: {e}")

        # ====================================================
        # STEP 6: Channel name extraction
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 6: CHANNEL NAME EXTRACTION")
        print("=" * 70)

        channel_selectors = [
            "ytd-channel-name #text",
            "ytd-channel-name yt-formatted-string",
            "#channel-name #text",
            "#channel-name yt-formatted-string",
            "ytd-channel-name a",
            "#text.ytd-channel-name",
            "yt-formatted-string.ytd-channel-name",
            ".yt-lockup-metadata-view-model-wiz__metadata .yt-core-attributed-string",
        ]

        for sel in channel_selectors:
            try:
                elements = driver.find_elements(By.CSS_SELECTOR, sel)
                if elements:
                    texts = [e.text[:40] for e in elements[:3] if e.text]
                    print(f"  {sel}")
                    print(f"    Found {len(elements)} | First: {texts}")
            except:
                pass

        # ====================================================
        # STEP 7: Link extraction - where are the video URLs?
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 7: VIDEO LINK EXTRACTION")
        print("=" * 70)

        link_selectors = [
            "a#thumbnail",
            "a#video-title-link",
            "a#video-title",
            "a[href*='watch?v=']",
            "a[href*='/shorts/']",
            "a.yt-simple-endpoint[href*='watch']",
            "a.ytd-thumbnail[href*='watch']",
        ]

        for sel in link_selectors:
            try:
                elements = driver.find_elements(By.CSS_SELECTOR, sel)
                if elements:
                    hrefs = [e.get_attribute("href")[:70] for e in elements[:3] if e.get_attribute("href")]
                    print(f"  {sel}")
                    print(f"    Found {len(elements)} | First: {hrefs}")
            except:
                pass

        # ====================================================
        # STEP 8: Thumbnail extraction
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 8: THUMBNAIL EXTRACTION")
        print("=" * 70)

        thumb_selectors = [
            "ytd-thumbnail img",
            "ytd-thumbnail:not([hidden]) img",
            "yt-image img",
            "img.yt-core-image",
            "img[src*='ytimg']",
            "img[src*='i.ytimg.com']",
        ]

        for sel in thumb_selectors:
            try:
                elements = driver.find_elements(By.CSS_SELECTOR, sel)
                if elements:
                    srcs = [e.get_attribute("src")[:70] for e in elements[:2] if e.get_attribute("src")]
                    print(f"  {sel}")
                    print(f"    Found {len(elements)} | First: {srcs}")
            except:
                pass

        # ====================================================
        # STEP 9: Full outer HTML of first rich-item-renderer
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 9: RAW outerHTML OF FIRST VIDEO CARD")
        print("=" * 70)

        for card_type in ["ytd-rich-item-renderer", "ytd-video-renderer", "yt-lockup-view-model"]:
            cards = driver.find_elements(By.CSS_SELECTOR, card_type)
            if cards and len(cards) > 0:
                html = cards[0].get_attribute("outerHTML")
                print(f"\n<{card_type}> outerHTML ({len(html)} chars):")
                # Print first 3000 chars
                print(html[:3000])
                if len(html) > 3000:
                    print(f"\n... truncated ({len(html)} total chars)")
                break

        # ====================================================
        # STEP 10: Grid/container structure
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 10: GRID CONTAINER STRUCTURE")
        print("=" * 70)

        grid = driver.find_elements(By.CSS_SELECTOR, "ytd-rich-grid-renderer")
        if grid:
            print("\nytd-rich-grid-renderer found!")
            contents = grid[0].find_elements(By.CSS_SELECTOR, ":scope > #contents")
            if contents:
                children = contents[0].find_elements(By.XPATH, "./*")
                print(f"  #contents has {len(children)} direct children:")
                for i, child in enumerate(children[:15]):
                    tag = child.tag_name
                    el_id = child.get_attribute("id") or ""
                    classes = (child.get_attribute("class") or "")[:40]
                    inner_count = len(child.find_elements(By.XPATH, "./*"))
                    print(f"    [{i}] <{tag}> id={el_id} class={classes} ({inner_count} children)")
            else:
                print("  No #contents found! Direct children:")
                children = grid[0].find_elements(By.XPATH, "./*")
                for i, child in enumerate(children[:15]):
                    tag = child.tag_name
                    el_id = child.get_attribute("id") or ""
                    print(f"    [{i}] <{tag}> id={el_id}")
        else:
            print("No ytd-rich-grid-renderer found!")
            # Check what IS in the primary area
            primary = driver.find_elements(By.CSS_SELECTOR, "#primary, ytd-browse, ytd-page-manager")
            if primary:
                children = primary[0].find_elements(By.XPATH, "./*")
                print(f"Primary area ({primary[0].tag_name}) has {len(children)} children:")
                for i, child in enumerate(children[:10]):
                    tag = child.tag_name
                    el_id = child.get_attribute("id") or ""
                    print(f"    [{i}] <{tag}> id={el_id}")

        # ====================================================
        # STEP 11: Navigate to search results page
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 11: SEARCH RESULTS PAGE")
        print("=" * 70)

        driver.get("https://www.youtube.com/results?search_query=python+tutorial")
        time.sleep(5)

        print(f"Search page title: {driver.title}")

        for card_type in card_selectors:
            elements = driver.find_elements(By.CSS_SELECTOR, card_type)
            if elements:
                print(f"  Found {len(elements):3d} x <{card_type}>")

        # Dump first search result card
        for card_type in ["ytd-video-renderer", "ytd-rich-item-renderer", "yt-lockup-view-model"]:
            cards = driver.find_elements(By.CSS_SELECTOR, card_type)
            if cards:
                print(f"\n--- First search <{card_type}> tree ---")
                print(dump_element_tree(cards[0], max_depth=7))
                break

        # ====================================================
        # STEP 12: Navigate to a video page (sidebar)
        # ====================================================
        print("\n" + "=" * 70)
        print("STEP 12: VIDEO WATCH PAGE (SIDEBAR)")
        print("=" * 70)

        # Find a video link and navigate to it
        links = driver.find_elements(By.CSS_SELECTOR, "a[href*='watch?v=']")
        if links:
            video_url = links[0].get_attribute("href")
            print(f"Navigating to: {video_url}")
            driver.get(video_url)
            time.sleep(5)

            for card_type in card_selectors:
                elements = driver.find_elements(By.CSS_SELECTOR, card_type)
                if elements:
                    print(f"  Found {len(elements):3d} x <{card_type}>")

            # Check sidebar structure
            sidebar = driver.find_elements(By.CSS_SELECTOR, "ytd-watch-next-secondary-results-renderer")
            if sidebar:
                children = sidebar[0].find_elements(By.XPATH, "./*")
                print(f"\nSidebar has {len(children)} direct children:")
                for i, child in enumerate(children[:10]):
                    tag = child.tag_name
                    el_id = child.get_attribute("id") or ""
                    print(f"    [{i}] <{tag}> id={el_id}")

        print("\n" + "=" * 70)
        print("DONE!")
        print("=" * 70)

    except Exception as e:
        print(f"\nERROR: {e}")
        import traceback
        traceback.print_exc()
    finally:
        driver.quit()

if __name__ == "__main__":
    inspect_youtube()

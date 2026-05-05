import json
import os
import sys
import serpapi

def main() -> int:
    payload = json.loads(sys.stdin.read() or "{}")
    operation = payload.get("operation")
    query = payload.get("query") or payload.get("keywords", "")
    max_results = payload.get("max_results", 10)

    api_key = os.getenv("SERPAPI_KEY")
    if not api_key:
        print(json.dumps({"error": "SERPAPI_KEY not set"}))
        return 1

    client = serpapi.Client(api_key=api_key)

    try:
        if operation == "text":
            print(f"SerpApi: Searching Google for '{query}'", file=sys.stderr)
            results = client.search({
                "engine": "google",
                "q": query,
                "num": max_results
            })
            # SerpApi returns a dict, extract organic_results
            organic = results.get("organic_results", [])
            print(f"SerpApi: Found {len(organic)} results", file=sys.stderr)
            print(json.dumps({"results": organic}))
            return 0

        if operation == "news":
            print(f"SerpApi: Searching Google News for '{query}'", file=sys.stderr)
            results = client.search({
                "engine": "google_news",
                "q": query,
                "num": max_results
            })
            news = results.get("news_results", [])
            print(f"SerpApi: Found {len(news)} news results", file=sys.stderr)
            print(json.dumps({"results": news}))
            return 0

        if operation == "images":
            print(f"SerpApi: Searching Google Images for '{query}'", file=sys.stderr)
            results = client.search({
                "engine": "google_images",
                "q": query,
                "num": max_results
            })
            images = results.get("images_results", [])
            print(f"SerpApi: Found {len(images)} image results", file=sys.stderr)
            print(json.dumps({"results": images}))
            return 0

        if operation == "videos":
            print(f"SerpApi: Searching YouTube for '{query}'", file=sys.stderr)
            results = client.search({
                "engine": "youtube",
                "search_query": query,
                "num": max_results
            })
            videos = results.get("video_results", [])
            print(f"SerpApi: Found {len(videos)} video results", file=sys.stderr)
            print(json.dumps({"results": videos}))
            return 0

        raise SystemExit(f"Unsupported operation: {operation}")
    except Exception as exc:
        print(f"SerpApi: Error - {str(exc)}", file=sys.stderr)
        print(json.dumps({"error": str(exc)}))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())

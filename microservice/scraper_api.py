#!/usr/bin/env python3
import json
import sys
import argparse
from main import scrape_url

def main():
    parser = argparse.ArgumentParser(description='Scrape URL and return JSON')
    parser.add_argument('--url', required=True, help='URL to scrape')
    parser.add_argument('--method', default='GET', help='HTTP method')
    parser.add_argument('--timeout', type=int, default=30, help='Timeout in seconds')
    parser.add_argument('--json', action='store_true', help='Output as JSON')
    
    args = parser.parse_args()
    
    try:
        # Scrape the URL
        results = scrape_url(
            url=args.url,
            method=args.method,
            timeout=args.timeout
        )
        
        # Output as JSON for Node.js to parse
        if args.json:
            print(json.dumps(results, indent=2, default=str))
        else:
            # Default pretty print
            for result in results:
                print(f"\nRequest: {result['request']['url']}")
                print(f"Status: {result['response'].get('status_code', 'N/A')}")
        
        sys.exit(0)
        
    except Exception as e:
        error_result = [{
            "url": args.url,
            "request": {
                "url": args.url,
                "method": args.method,
            },
            "response": {},
            "metadata": {
                "timestamp": None,
                "final_url": None,
                "content_type": None
            },
            "error": str(e)
        }]
        
        if args.json:
            print(json.dumps(error_result, indent=2, default=str))
        else:
            print(f"Error: {e}", file=sys.stderr)
        
        sys.exit(1)

if __name__ == "__main__":
    main()
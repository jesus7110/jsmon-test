import json
from datetime import datetime
from typing import Dict, Optional, Any, List
from playwright.sync_api import sync_playwright, Page, Request, Response


def scrape_url(url: str, 
               method: str = "GET", 
               headers: Optional[Dict[str, str]] = None,
               body: Optional[str] = None,
               timeout: int = 30,
               wait_until: str = "networkidle") -> List[Dict[str, Any]]:
    """
    Scrape a URL using browser automation and capture ALL HTTP requests/responses
    that occur during page load.
    
    Args:
        url: Target URL to scrape
        method: HTTP method (GET, POST, PUT, DELETE, etc.)
        headers: Custom request headers
        body: Request body for POST/PUT requests
        timeout: Page load timeout in seconds
        wait_until: When to consider navigation succeeded ('load', 'domcontentloaded', 'networkidle')
    
    Returns:
        List of dictionaries, each containing request and response information
        matching the MongoDB schema format
    """
    
    all_transactions = []
    captured_responses = {}  # Map request_id to response data
    
    def handle_request(request: Request):
        """Capture request information when it's initiated."""
        request_timestamp = datetime.now().isoformat()
        
        # Get request headers
        request_headers = {}
        if headers:
            request_headers.update(headers)
        
        # Add headers from the actual request
        for header_name, header_value in request.headers.items():
            request_headers[header_name] = header_value
        
        # Get request body
        request_body = None
        if request.post_data:
            request_body = request.post_data
        
        # Store request data
        request_data = {
            "url": url,
            "request": {
                "url": request.url,
                "method": request.method,
                "headers": request_headers,
                "body": request_body
            },
            "response": {},
            "metadata": {
                "timestamp": request_timestamp,
                "final_url": None,
                "content_type": None
            },
            "error": None,
            "start_time": datetime.now()
        }
        
        # Store in captured_responses with request URL as key
        captured_responses[request.url] = request_data
        all_transactions.append(request_data)
    
    def handle_response(response: Response):
        """Capture response information when it's received."""
        try:
            request_url = response.url
            
            # Find the matching request
            transaction = None
            for txn in all_transactions:
                if txn["request"]["url"] == request_url:
                    transaction = txn
                    break
            
            # If transaction not found, create a new one
            if not transaction:
                transaction = {
                    "url": url,
                    "request": {
                        "url": request_url,
                        "method": response.request.method,
                        "headers": dict(response.request.headers),
                        "body": response.request.post_data
                    },
                    "response": {},
                    "metadata": {
                        "timestamp": datetime.now().isoformat(),
                        "final_url": None,
                        "content_type": None
                    },
                    "error": None
                }
                all_transactions.append(transaction)
            
            # Calculate response time
            end_time = datetime.now()
            if "start_time" in transaction:
                response_time = (end_time - transaction["start_time"]).total_seconds() * 1000
            else:
                response_time = 0
            
            # Get response headers
            response_headers = {}
            for header_name, header_value in response.headers.items():
                response_headers[header_name] = header_value
            
            # Get response body
            try:
                response_body_text = response.text()
                response_body_size = len(response_body_text.encode('utf-8'))
            except Exception as e:
                # If text() fails (e.g., binary content), try to get body as bytes
                try:
                    response_body_bytes = response.body()
                    response_body_text = response_body_bytes.decode('utf-8', errors='replace')
                    response_body_size = len(response_body_bytes)
                except Exception:
                    response_body_text = None
                    response_body_size = 0
            
            # Update transaction with response data
            transaction["response"] = {
                "status_code": response.status,
                "status_text": response.status_text,
                "headers": response_headers,
                "body": response_body_text,
                "body_size": response_body_size,
                "response_time_ms": round(response_time, 2)
            }
            
            # Update metadata
            transaction["metadata"]["final_url"] = response.url
            transaction["metadata"]["content_type"] = response.headers.get('content-type', 'unknown')
            
            # Clean up start_time if it exists
            if "start_time" in transaction:
                del transaction["start_time"]
        
        except Exception as e:
            # If we can't capture response, mark with error
            transaction = None
            for txn in all_transactions:
                if txn["request"]["url"] == response.url:
                    transaction = txn
                    break
            
            if transaction:
                transaction["error"] = f"Error capturing response: {str(e)}"
    
    def handle_request_failed(request: Request):
        """Handle failed requests."""
        transaction = None
        for txn in all_transactions:
            if txn["request"]["url"] == request.url:
                transaction = txn
                break
        
        if not transaction:
            transaction = {
                "url": url,
                "request": {
                    "url": request.url,
                    "method": request.method,
                    "headers": dict(request.headers),
                    "body": request.post_data
                },
                "response": {},
                "metadata": {
                    "timestamp": datetime.now().isoformat(),
                    "final_url": None,
                    "content_type": None
                },
                "error": f"Request failed: {request.failure}"
            }
            all_transactions.append(transaction)
        else:
            transaction["error"] = f"Request failed: {request.failure}"
    
    try:
        with sync_playwright() as p:
            # Launch browser (headless mode)
            browser = p.chromium.launch(headless=True)
            context = None
            
            try:
                context = browser.new_context(
                    user_agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
                )
                
                # Create a new page
                page = context.new_page()
                
                # Set up event listeners
                page.on("request", handle_request)
                page.on("response", handle_response)
                page.on("requestfailed", handle_request_failed)
                
                # Navigate to the URL
                navigation_options = {
                    "timeout": timeout * 1000,  # Playwright uses milliseconds
                    "wait_until": wait_until
                }
                
                # Set additional headers if provided
                if headers:
                    context.set_extra_http_headers(headers)
                
                # Handle different HTTP methods
                if method == "GET":
                    page.goto(url, **navigation_options)
                elif method == "POST":
                    page.goto(url, **navigation_options)
                    # For POST, we would need to intercept before navigation
                    # This is a simplified version - full POST support would need request interception
                    if body:
                        # Note: Playwright's goto doesn't support POST with body directly
                        # You might need to use page.route() for full POST support
                        page.evaluate(f"""
                            fetch('{url}', {{
                                method: 'POST',
                                headers: {{'Content-Type': 'application/json'}},
                                body: JSON.stringify({body})
                            }})
                        """)
                else:
                    page.goto(url, **navigation_options)
                
                # Wait a bit more to ensure all async requests complete
                page.wait_for_timeout(2000)  # Wait 2 seconds for any delayed requests
                
            finally:
                # Clean up browser resources
                if context:
                    context.close()
                browser.close()
    
    except Exception as e:
        # If browser automation fails, create an error entry
        error_transaction = {
            "url": url,
            "request": {
                "url": url,
                "method": method,
                "headers": headers or {},
                "body": body
            },
            "response": {},
            "metadata": {
                "timestamp": datetime.now().isoformat(),
                "final_url": None,
                "content_type": None
            },
            "error": f"Browser automation error: {str(e)}"
        }
        all_transactions.append(error_transaction)
    
    # Ensure we have at least one transaction (the main page load)
    if not all_transactions:
        # Fallback: create a basic transaction
        all_transactions.append({
            "url": url,
            "request": {
                "url": url,
                "method": method,
                "headers": headers or {},
                "body": body
            },
            "response": {},
            "metadata": {
                "timestamp": datetime.now().isoformat(),
                "final_url": None,
                "content_type": None
            },
            "error": "No network traffic captured"
        })
    
    return all_transactions


def print_result(results: List[Dict[str, Any]]) -> None:
    """Pretty print the scraping results."""
    
    print("\n" + "="*80)
    print(f"HTTP TRANSACTION DETAILS - {len(results)} REQUEST(S) CAPTURED")
    print("="*80)
    
    for idx, result in enumerate(results, 1):
        print(f"\n{'='*80}")
        print(f"TRANSACTION #{idx}")
        print(f"{'='*80}")
        
        # Print Request Information
        print("\n📤 REQUEST:")
        print("-" * 80)
        print(f"URL:     {result['request'].get('url', 'N/A')}")
        print(f"Method:  {result['request'].get('method', 'N/A')}")
        print(f"\nHeaders:")
        for key, value in result['request'].get('headers', {}).items():
            print(f"  {key}: {value}")
        
        if result['request'].get('body'):
            print(f"\nBody:\n{result['request']['body']}")
        
        # Print Response Information
        print("\n📥 RESPONSE:")
        print("-" * 80)
        
        if result.get('error'):
            print(f"❌ Error: {result['error']}")
        
        if result['response']:
            print(f"Status:  {result['response'].get('status_code', 'N/A')} {result['response'].get('status_text', '')}")
            print(f"Time:    {result['response'].get('response_time_ms', 0)} ms")
            print(f"Size:    {result['response'].get('body_size', 0)} bytes")
            
            print(f"\nHeaders:")
            for key, value in result['response'].get('headers', {}).items():
                print(f"  {key}: {value}")
            
            print(f"\nBody Preview (first 500 chars):")
            body = result['response'].get('body', '') or ''
            print(body[:500] if len(body) > 500 else body)
            if len(body) > 500:
                print(f"\n... (truncated, total {len(body)} characters)")
        
        # Print Metadata
        print("\n📊 METADATA:")
        print("-" * 80)
        for key, value in result['metadata'].items():
            print(f"{key}: {value}")
    
    print("\n" + "="*80 + "\n")


def main():
    """Main function with example usage."""
    
    print("URL Scraper using Playwright - Captures All Network Traffic")
    print("=" * 80)
    
    # Interactive mode
    print("\n" + "="*80)
    print("Interactive Mode - Enter your own URL")
    print("="*80)
    
    try:
        user_url = input("\nEnter URL to scrape (or press Enter to skip): ").strip()
        if user_url:
            print("\n⏳ Loading page and capturing network traffic...")
            results = scrape_url(user_url)
            print_result(results)
            
            # Optionally save to JSON
            save_json = input("\nSave results to JSON file? (y/n): ").strip().lower()
            if save_json == 'y':
                filename = f"scrape_results_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
                with open(filename, 'w', encoding='utf-8') as f:
                    json.dump(results, f, indent=2, ensure_ascii=False)
                print(f"✅ Results saved to {filename}")
    except KeyboardInterrupt:
        print("\n\nExiting...")


if __name__ == "__main__":
    main()

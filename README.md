# SEC Filing Lookup API

Search the SEC EDGAR database by company name and retrieve recent filings with direct archive links. No API key required.

## Endpoint

```
GET https://sec-filing-lookup.mandeepcheema.workers.dev/
```

## Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `companyName` | string | yes | Company name to search (e.g. `Apple`, `Tesla`) |
| `formType` | string | no | Filter by SEC form type (e.g. `10-K`, `10-Q`, `8-K`) |
| `limit` | integer | no | Max filings to return — 1 to 40, default `10` |

## Examples

```
GET /?companyName=Apple&limit=5
GET /?companyName=Tesla&formType=8-K&limit=10
GET /?companyName=Microsoft&formType=10-K
```

## Response

```json
{
  "data": {
    "company": {
      "name": "APPLE INC",
      "cik": "320193",
      "ticker": "AAPL",
      "sic": "3571",
      "sicDescription": "ELECTRONIC COMPUTERS",
      "stateOfIncorporation": "CA"
    },
    "filings": [
      {
        "accessionNumber": "0000320193-24-000123",
        "filingDate": "2024-11-01",
        "form": "10-K",
        "primaryDocument": "aapl-20240928.htm",
        "description": "Annual report",
        "url": "https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/"
      }
    ],
    "alternativeMatches": [
      { "name": "APPLE HOSPITALITY REIT INC", "cik": "1418121", "ticker": "APLE" }
    ]
  },
  "meta": {
    "api": "sec-filing-lookup",
    "version": "1.0.0",
    "query": { "companyName": "Apple", "formType": null, "limit": 5 },
    "totalFilingsReturned": 5,
    "source": "data.sec.gov/submissions"
  }
}
```

## Rate Limits

| Plan | Requests/minute |
|------|----------------|
| Free | 10 |
| Basic | 60 |
| Pro | 300 |
| Ultra | 1,000 |

Rate limit headers are included on every response: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

## Data Source

All data is sourced from the [SEC EDGAR public API](https://www.sec.gov/developer) — no authentication required by the upstream source.

- Company index: `https://www.sec.gov/files/company_tickers.json`
- Submissions: `https://data.sec.gov/submissions/CIK{cik}.json`

## Health Check

```
GET /health
→ { "status": "ok", "api": "sec-filing-lookup", "version": "1.0.0" }
```

## Available On

- Live endpoint: `https://sec-filing-lookup.mandeepcheema.workers.dev`

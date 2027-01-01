# IPO Pulse

A lightweight dashboard for **NSE Mainboard IPOs only**.

## Current scope
- Open and upcoming IPO cards with opening and closing dates
- Price band and unofficial GMP fields (with source attribution)
- Day-wise subscription history: QIB, NII, Retail and total
- India Standard Time display
- Responsive static dashboard hosted on GitHub Pages

## Data status
The initial deployment intentionally contains no fabricated IPO listings, subscription figures or GMP values. The dashboard reads `ipo-data.json`. A permitted and reliable market-data provider still needs to be connected before automatic 10-minute refreshes can be enabled. NSE endpoints may restrict automated access, so the data ingestion path must be validated rather than assumed.

## Data file format
```json
{
  "updatedAt": "2027-01-01T10:00:00+05:30",
  "source": "Provider name / URL",
  "ipos": [
    {
      "name": "Example Ltd",
      "symbol": "EXAMPLE",
      "openDate": "2027-01-10",
      "closeDate": "2027-01-12",
      "priceBand": "₹100–₹110",
      "gmp": { "value": "₹12", "source": "Source name", "updatedAt": "2027-01-01T10:00:00+05:30" },
      "subscription": { "total": 2.4 },
      "subscriptionHistory": [
        { "day": "Day 1", "qib": 1.2, "nii": 2.1, "retail": 3.4, "total": 2.4 }
      ]
    }
  ]
}
```

## Deploy
A GitHub Actions workflow deploys the repository to GitHub Pages whenever code is pushed to `main`. In repository Settings → Pages, set the source to **GitHub Actions** if it is not already selected.

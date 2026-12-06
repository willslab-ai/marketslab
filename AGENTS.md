# MarketsLab — Agent Development Guide

MarketsLab is a public, MIT-licensed open-source project under **`github.com/willslab-ai/marketslab`** by **Will Cunningham** ([WillsLab](https://willslab.ai)).

## Core Boundaries

1. **Zero MLS / Private Data Redistribution**
   - Never commit real MLS exports (BAREIS or any other MLS), client appraisal reports, or confidential property records.
   - All bundled sample datasets must use **100% synthetic transaction/property attributes** placed on public open-data government address points, paired only with federal public-domain basemaps (USGS National Map, USDA NAIP via USGS, U.S. Census TIGERweb).
2. **Zero-Dependency, Single-File Deliverable**
   - Keep zero runtime npm dependencies.
   - `npm run build` must always produce a standalone offline `dist/marketslab.html` that opens cleanly via `file://` as well as a web-ready `dist/index.html` + `dist/sample/` directory.
3. **Mathematical Auditability**
   - Preserve independent regression verification (`fitSales` / `fitPolynomial` via Gram-Schmidt QR vs. `verificationFit` via Householder reflections) and unit tests confirming their agreement.
4. **Honest Attribution**
   - Describe development as **built through collaboration with coding agents** / **agentic coding** (never "autonomously AI-built").

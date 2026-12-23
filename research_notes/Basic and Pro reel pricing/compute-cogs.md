# Cloud COGS for 20 vs 50 monthly 60-second reels

Research date: 24 December 2026. All money figures are **public on-demand list prices in USD**. Optional INR uses **₹92.84 per USD** (mid-market 24 Dec 2026). No unpublished vendor discounts are applied. Account-level free tiers (CloudFront 1 TB, AWS 100 GB internet transfer, R2 10 GB-month, Cloud Run vCPU-second allowances) are **named but excluded from per-user COGS**, because they do not scale per paying seat.

**Scope of COGS.** Media path only: object storage of originals + ingest derivatives, PUT/GET, egress of proxy/preview reads, and a small FFmpeg worker. Excluded: API hosts, Postgres, Redis, auth, TLS, support, and Phase 2 server-side final render (v1 export is local in the browser).

**Two planning cases (used throughout).**

| Label | What it is | Stored set (SYSTEM_DESIGN ingest-v1) |
|---|---|---|
| **Typical** | One 30 s 1080p30 SDR phone clip per reel | original + 60 fps edit master + 540×960 proxy + FLAC audio master + AAC preview + peaks + poster + 1 fps filmstrip |
| **Top model** | One 60 s 1080p60 clip; 16 Mbps master + 720p proxy | same derivative set; proxy sized at 720×1280 as requested for this case |

**Core size formula (used everywhere):**

```text
size_MB = bitrate_Mbps × duration_s / 8
```

`MB` = 10⁶ bytes, `GB` = 10⁹ bytes. AWS/GCP often bill in GiB (2³⁰ bytes); using decimal GB **overstates storage/egress GB by ~7%**, which is conservative for a cost floor.

**Retention model.** 1-month retention = this month’s reels only. 12-month retention = steady-state library of 12 × monthly reels (user at the plan cap, nothing deleted). Compute, PUT, and proxy egress accrue on **new reels each month**; storage is on the **whole retained library**.

---

## What is a realistic stored size per reel (master + proxy + thumbs + audio) in MB?

### Takeaway

Plan on **~85 MB stored per typical reel** (30 s 1080p30 phone clip including the original) and **~275 MB per top-model reel** (60 s 1080p60 16 Mbps master + 720p proxy + 1080p60 original). Derivatives without the original are **~54 MB typical** and **~175 MB top-model**. A 4K60 original blows the original line up to **~440 MB/min**, so one 60 s 4K60 source plus 1080p derivatives is **~615 MB**.

### Cited Findings

- Reel v1 stores an untouched **original** plus `render.mp4` (H.264 High, CRF ≈ 16–18, CFR 60 fps, audio stripped), `preview.mp4` (H.264, longest edge 960 so **540 × 960** vertical, CFR 60 fps, keyframe ~0.5 s, no B-frames, **~2–4 Mbps**), `audio-master.flac` (48 kHz stereo 24-bit), `audio-preview.m4a` (**~160 kbps** AAC), `peaks.bin`, poster WebP, and ~1 fps filmstrip WebP. — [SYSTEM_DESIGN.md §8.2](file:///E:/reel-editor/SYSTEM_DESIGN.md)
- Final **export** (not stored in v1) is 1080 × 1920 MP4, **~10 Mbps at 1080p30 or ~16 Mbps at 1080p60**, AAC 192 kbps, max 60 s; export is **local in the browser**. — [SYSTEM_DESIGN.md §2.1](file:///E:/reel-editor/SYSTEM_DESIGN.md)
- Apple’s iOS Camera “a minute of video will be approximately” figures with High Efficiency (HEVC), from Settings, as recorded in Nov 2026: **1080p30 ≈ 60–65 MB/min**, **1080p60 ≈ 90–100 MB/min**, **4K60 ≈ 400–440 MB/min**. HDR-on 1080p30 is 65 MB/min; HDR-off HEVC 1080p30 is **60 MB/min**. Most Compatible (H.264) 1080p30 is **130 MB/min**. — [Daniel Yakobian, 20 Nov 2026](https://danielyakobian.com/blog/why-iphone-videos-are-so-big.html)
- Converting those Apple MB/min figures with `Mbps = MB_per_min × 8 / 60` (decimal MB): 1080p30 HEVC HDR-off **≈ 8.0 Mbps**, 1080p30 HEVC HDR-on **≈ 8.7 Mbps**, 1080p60 HEVC HDR-on **≈ 13.3 Mbps**, 4K60 HEVC HDR-on **≈ 58.7 Mbps**, H.264 1080p30 **≈ 17.3 Mbps**. — [Diskmaker bitrate table from Apple MB/min, 2026](https://diskmaker.jp/iphone-douga-bitrate-mbps/)
- Independent ffprobe of 13 iPhone 16 SDR 1080p30 HEVC clips: **12 of 13 were 58–62 MB/min, average ~8 Mbps**. Four iPhone 13 H.264 1080p30 clips: **99–118 MB/min, ~13–16 Mbps**. — [ContentCam, 24 Oct 2026](https://contentcam.app/ko/blog/iphone-high-efficiency-vs-most-compatible/)
- libx264 **CRF 18**, preset medium, **30 s of high-motion 1080p59.94**, video-only: **46.1 MB → 12,296 kbps** (12.3 Mbps). CRF 23 on the same clip was 6.9 Mbps. Author notes slow talking-head footage sits “two or three CRF steps cheaper.” — [Charjit, 16 Jun 2026](https://charj.it/blog/ffmpeg-crf-vs-bitrate)
- x264 rule of thumb: **±6 CRF ≈ half/double file size**; sane CRF 18–28; default 23. — [slhck CRF guide](https://slhck.info/video/2017/02/24/crf-guide.html)
- YouTube’s H.264 SDR recommended upload table (commonly used as a 1080p bitrate anchor): **8 Mbps at 1080p 24–30 fps**, **12 Mbps at 1080p 48–60 fps**. — [rulesofthumb video bitrate](https://rulesofthumb.info/computers/video-bitrate)

**Worked typical reel (30 s, 1080p30 HEVC original, 1 clip).**

```text
original     =  8.0 Mbps × 30 / 8 = 30.0 MB     # Apple 60 MB/min HEVC 1080p30, SDR
edit master  = 10.0 Mbps × 30 / 8 = 37.5 MB     # 60 fps CRF~18; 30 fps source duplicates frames
preview.mp4  =  3.0 Mbps × 30 / 8 = 11.25 MB    # mid of SYSTEM_DESIGN 2–4 Mbps, 540×960
audio FLAC   = 48_000 × 2 × 24 / 8 × 30 / 1e6
             = 8.64 MB PCM; × 0.50            =  4.3 MB   # 50% FLAC ratio: assumption
audio-preview=  0.160 Mbps × 30 / 8 =  0.60 MB
peaks+poster+filmstrip (30 tiles × ~10 KB)     ≈  0.4 MB  # order-of-magnitude
------------------------------------------------
TOTAL with original                            ≈ 84 MB  → plan 85 MB
TOTAL derivatives only                         ≈ 54 MB
```

**Worked top-model reel (60 s, 16 Mbps 1080p60 master, 720p proxy).**

```text
original 1080p60 HEVC = 100 MB/min × 1 min     = 100 MB   # Apple 90–100 MB/min
edit master           = 16 Mbps × 60 / 8       = 120 MB   # product 1080p60 contract
preview 720p          =  6 Mbps × 60 / 8       =  45 MB   # 3 Mbps×(720×1280)/(540×960)≈5.3, round 6
audio FLAC            = 17.28 MB PCM × 0.50    =   8.6 MB
audio-preview         =  0.160 × 60 / 8        =   1.2 MB
thumbs (60 tiles)                              ≈   0.6 MB
------------------------------------------------
TOTAL with original                            ≈ 275 MB
TOTAL derivatives only                         ≈ 175 MB
4K60 original swap    = 440 MB + 175           ≈ 615 MB
```

720p proxy bitrate is **not** in SYSTEM_DESIGN (v1 proxy is 540×960 at 2–4 Mbps). 6 Mbps is a pixel-count scale of the 3 Mbps midpoint; a 4–8 Mbps band is **30–60 MB** for 60 s.

### Inferences

- CRF 16 versus 18: 2 steps of a 6-step doubling is **2^(2/6) ≈ 1.26×** bitrate. A 12.3 Mbps CRF 18 1080p60 master would be **~15.5 Mbps at CRF 16** (58 MB / 30 s, 116 MB / 60 s). Using 10 Mbps (typical) and 16 Mbps (top) brackets that band.
- Conforming 30 fps → 60 fps by **frame duplication** should make the 60 fps master cheaper than a native 60 fps encode (duplicate frames compress almost for free). 10 Mbps for a 30 fps-sourced master is therefore a **mid/high** typical, not a floor.
- A reel is a 60 s **project**, not necessarily one file. Two 30 s clips for one 60 s reel **≈ 2 × 85 MB = 170 MB** stored, while preview egress is still ~60 s of proxy (see bandwidth section).
- Thumbnails and peaks are **< 2%** of stored bytes. Original + master + proxy dominate.
- v1 does **not** store the local MP4 export in the cloud unless Phase 2 server render is used.

### Gaps

- No public corpus of *this* product’s CRF 16–18 1080×1920 60 fps masters; Charjit’s 12.3 Mbps is one 30 s high-motion 1080p60 clip, not vertical phone footage.
- FLAC ratio for 48 kHz 24-bit speech/music mixes was not measured; 50% is an assumption (range 40–70% would be 3.5–6.0 MB per 30 s).
- WebP poster/filmstrip bytes were not measured; 0.4–0.6 MB is an order-of-magnitude placeholder.
- How many source clips a “reel” typically contains was not specified; COGS below uses **1 clip per reel** unless noted.

---

## AWS / GCP / Cloudflare R2 December 2026 list prices (storage, PUT/GET, egress, small FFmpeg worker)

### Takeaway

Us-east-1 **S3 Standard is $0.023/GB-month**, **$0.005 per 1,000 PUT**, **$0.004 per 10,000 GET**. CloudFront US/EU is **$0.085/GB** after a **1 TB/month free** allowance; S3-to-internet is commonly **$0.09/GB** after **100 GB/month** AWS-wide free transfer. **R2 Standard is $0.015/GB-month in December 2026**, rising to **$0.0185 on 1 Jan 2027** for new PAYG, with **$4.50/M Class A**, **$0.36/M Class B**, and **$0 egress**. GCS Standard Iowa is **~$0.020/GiB-month** and **$0.12/GiB** internet egress (first 10 TiB). A 2 vCPU Fargate Linux x86 task in us-east-1 is **$0.000011244 per vCPU-second + $0.000001235 per GB-second**; Cloud Run Jobs (instance-based) are **$0.000018 per vCPU-second + $0.000002 per GiB-second**.

### Cited Findings

**Object storage**

- Amazon S3 Standard, US East (N. Virginia), AWS Price List **publication 2026-12-14**, SKU effective **2026-12-01**: **$0.023/GB-month first 50 TB**, **$0.022 next 450 TB**, **$0.021 over 500 TB**. — [AWS Price List CSV us-east-1 AmazonS3](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-1/index.csv); same first-50-TB rate in [CloudRoute, Price List 2026-11-09](https://www.cloudroutehq.com/aws/s3-pricing)
- Same Price List: **$0.005 per 1,000 PUT, COPY, POST, or LIST** (S3-API-Tier1); **$0.004 per 10,000 GET and all other requests** (S3-API-Tier2). DELETE is free per the S3 pricing page. — [AWS Price List CSV](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/us-east-1/index.csv); [S3 pricing](https://aws.amazon.com/s3/pricing/)
- S3: first **100 GB/month** data transfer out to the internet is free, aggregated across AWS services (except China and GovCloud); inbound is free; **S3 → CloudFront is free**. An official worked example uses **$0.09/GB** S3-to-internet in Europe (Ireland). US East first-10-TB internet transfer is reported as **$0.09/GB** after the 100 GB free by secondary sources citing the S3 page in Oct 2026. — [S3 pricing](https://aws.amazon.com/s3/pricing/); [Opslyft, 21 Oct 2026](https://www.opslyft.com/blog/amazon-s3-pricing-per-gb)
- GCS Standard, Iowa (us-central1), **hourly** list: **$0.000027397 per GiB-hour**. × 730 hours/month ≈ **$0.020/GiB-month**. Dual-region example on the same page uses **$0.022/GB/month** per constituent region. — [Cloud Storage pricing](https://cloud.google.com/storage/pricing)
- GCS Standard single-region operations: Class A (writes/lists) **$0.005 per 1,000**; Class B (reads) **$0.0004 per 1,000**. Internet egress, worldwide excluding Asia/Australia: **$0.12/GiB first 10 TiB**, **$0.11** next to 150 TiB, **$0.08** above. — [Cloud Storage pricing](https://cloud.google.com/storage/pricing)
- Cloudflare R2 Standard **as of this page on 24 Dec 2026**: storage **$0.0185/GB-month** in the live table, with a banner that the rate is **changing from $0.015 to $0.0185**. New PAYG on/after **1 Jan 2027** pays $0.0185 immediately; existing PAYG keeps **$0.015 until 15 Mar 2027**. Class A **$4.50/million**, Class B **$0.36/million**, IA storage **$0.01/GB-month**, IA retrieval **$0.01/GB**, **egress free** both classes. Free tier (Standard only): **10 GB-month, 1M Class A, 10M Class B**. Billable units **round up** (1.1 GB-month bills as 2). — [R2 pricing](https://developers.cloudflare.com/r2/pricing/); [Cloudflare changelog 8 Dec 2026](https://developers.cloudflare.com/changelog/post/2026-12-08-r2-pricing-update/)

**CDN egress (proxy delivery)**

- CloudFront Price List **publication 2026-12-18**, US and EU edges: **$0.085/GB first 10 TB** data transfer out; **First 1 TB of data transfer free each month** (Global-DataTransfer-Out-Bytes). US HTTPS GET/HEAD: **$0.0100 per 10,000**. Origin fetch from AWS (including S3) to CloudFront is free. — [AWS Price List AmazonCloudFront](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.csv); [CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/)
- CloudFront also sells **flat-rate** plans (Free $0 / Pro $15 / Business $200 / Premium $1,000 per distribution-month) with included transfer (Free 100 GB, paid plans 50 TB) and **no overage**. Those are a product bundle, not a per-GB list used below. — [CloudFront pricing](https://aws.amazon.com/cloudfront/pricing/)

**FFmpeg worker (vCPU-seconds)**

- AWS Fargate Linux/x86, US East (N. Virginia), official example: **$0.000011244 per vCPU-second**, **$0.000001235 per GB-second**, **$0.0000000308 per extra ephemeral-GB-second**. Billed per second, **1-minute minimum**, from image pull until task stop. 2 vCPU allows 4–16 GB RAM; 20 GB ephemeral included. ARM: **$0.0000089944 / vCPU-s** and **$0.0000009889 / GB-s**. — [Fargate pricing](https://aws.amazon.com/fargate/pricing/)
- Equivalent hourly (×3600): **$0.04048 / vCPU-hour** and **$0.004445 / GB-hour** x86, matching Price List checks in Nov–Dec 2026. — [comparecloudservices, prices 20 Dec 2026](https://comparecloudservices.com/providers/aws/services/aws-fargate/pricing); [Ployz, checked 3 Dec 2026](https://ployz.dev/blog/aws-fargate-pricing)
- Cloud Run **instance-based / Jobs**, default (us-central1 / Tier 1): **$0.000018 per vCPU-second**, **$0.000002 per GiB-second**. Request-based (default services) active CPU is **$0.000024 / vCPU-s**. Jobs free tier: **240,000 vCPU-seconds** and **450,000 GiB-seconds**/month at Tier 1. Rounded to **100 ms**. — [Cloud Run pricing](https://cloud.google.com/run/pricing)

**2 vCPU task-second (the unit used in COGS)**

```text
Fargate 2 vCPU / 4 GB (minimum RAM at 2 vCPU):
  2 × 0.000011244 + 4 × 0.000001235 = $0.000027428 per task-second
  = $0.000013714 per vCPU-second fully loaded with 2 GB RAM per vCPU

Cloud Run Jobs 2 vCPU / 4 GiB:
  2 × 0.000018 + 4 × 0.000002 = $0.000044 per task-second
```

Fargate x86 is **~38% cheaper** than Cloud Run Jobs at this shape. Fargate ARM would be ~20% below x86. No Savings Plans / CUDs / Spot are applied (those are discounts, not list).

### Inferences

- For v1, **R2 wins storage+egress** (cheaper GB-month than S3, $0 egress). Compute still has to live somewhere (Fargate, Cloud Run, or another VM); R2 is not a worker.
- Putting proxies on **CloudFront** (or R2) is the difference between “egress dominates” and “egress is cents,” once you are past the 1 TB CloudFront free tier. At 20–50 reels/user the free tier covers **thousands of users** of typical proxy traffic (see bandwidth section).
- S3 request fees at this volume are **noise** (< $0.01/user/month).

### Gaps

- The AWS S3 HTML pricing page is JS-rendered; internet **$0.09/GB** for us-east-1 is taken from the Ireland worked example plus Oct 2026 secondary citations of the S3 page, not from a us-east-1 SKU row in the truncated S3 CSV (that file’s `DataTransfer-Out-Bytes` row at $0 is AWS-internal outbound). Treat **$0.09/GB** as the standard published first-10-TB internet rate, and prefer CloudFront **$0.085/GB** for signed media.
- GCP Compute Engine n2-standard-2 hourly list was not pulled; Cloud Run Jobs is the apples-to-apples “small FFmpeg worker” analog.
- Cloudflare does not sell an FFmpeg worker; Workers CPU time is a different product and was not priced as a video transcoder.

---

## Monthly COGS for 20 vs 50 reels at 1-month and 12-month retention

### Takeaway

**Media COGS is cents to a few dollars per user per month**, even at 12-month retention. On AWS S3 + CloudFront + Fargate, typical-case **Basic (20 reels) is ~$0.18 at 1-month retention and ~$0.61 at 12-month**; **Pro (50) is ~$0.46 / ~$1.54**. Top-model 60 s 1080p60 raises 12-month Basic to **~$1.92** and Pro to **~$4.81**. R2 + Fargate is lower (**~$0.39 / ~$0.98** typical 12-month) because egress is $0. Storage is what grows with retention; compute and proxy egress do not, unless users re-open old projects.

### Cited Findings

Prices used (see previous section): S3 Standard **$0.023/GB-mo**, CloudFront US **$0.085/GB**, Fargate 2 vCPU/4 GB **$0.000027428/s**, R2 Standard **$0.015/GB-mo** (Dec 2026 list for existing PAYG) and **$0.0185** (announced 2027), GCS Standard **$0.020/GiB-mo**, GCS egress **$0.12/GiB**, Cloud Run Jobs 2 vCPU/4 GiB **$0.000044/s**.

Worker wall time (see next section): **150 s typical**, **300 s top-model**, on that 2 vCPU / 4 GB shape.

```text
Fargate compute / reel  = wall_s × $0.000027428
  typical 150 s → $0.00411
  top     300 s → $0.00823

Cloud Run compute / reel
  typical 150 s → $0.00660
  top     300 s → $0.01320

Storage GB-month        = reels × size_GB × retention_months
  typical size_GB = 0.085
  top     size_GB = 0.275

Egress GB / month       = reels × proxy_play_GB     # 3 plays, new reels only
  typical = 0.03555 GB/reel
  top     = 0.1386  GB/reel
```

**Requests (typical reel):** ~13 PUT (multipart original + ~7 derivative objects) and ~214 GET (1 worker read of original + ~180 0.5 s proxy ranges × 3 plays + thumbs). S3: `13/1000×$0.005 + 214/1000×$0.0004 ≈ $0.00015/reel` → **$0.003 / $0.008** at 20 / 50 reels. Included as a rounding line, not a driver.

#### Typical case (85 MB/reel, 3 × 11.25 MB proxy + 3 × 0.60 MB audio)

| Stack | 20 reels, 1 mo | 20 reels, 12 mo | 50 reels, 1 mo | 50 reels, 12 mo |
|---|---:|---:|---:|---:|
| **AWS S3 + CloudFront + Fargate** | **$0.18** | **$0.61** | **$0.46** | **$1.54** |
| — storage | 0.039 | 0.469 | 0.098 | 1.173 |
| — Fargate | 0.082 | 0.082 | 0.206 | 0.206 |
| — CloudFront egress | 0.060 | 0.060 | 0.151 | 0.151 |
| — S3 requests | 0.003 | 0.003 | 0.008 | 0.008 |
| **AWS S3 internet $0.09 (no CDN)** | 0.19 | 0.62 | 0.47 | 1.55 |
| **GCP GCS + Cloud Run + $0.12 egress** | **$0.25** | **$0.63** | **$0.64** | **$1.57** |
| — storage | 0.034 | 0.408 | 0.085 | 1.020 |
| — Cloud Run Jobs | 0.132 | 0.132 | 0.330 | 0.330 |
| — egress | 0.085 | 0.085 | 0.213 | 0.213 |
| **R2 @ $0.015 + Fargate (egress $0)** | **$0.11** | **$0.39** | **$0.28** | **$0.98** |
| **R2 @ $0.0185 + Fargate** | 0.12 | 0.46 | 0.29 | 1.16 |

AWS 12-month 20-reel build:

```text
storage  = 20 × 0.085 GB × 12 × $0.023 = $0.469
compute  = 20 × $0.00411               = $0.082
egress   = 20 × 0.03555 GB × $0.085    = $0.060
requests ≈                               $0.003
total                                  = $0.614
```

#### Top model (275 MB/reel, 3 × 45 MB 720p proxy + 3 × 1.2 MB audio)

| Stack | 20 / 1 mo | 20 / 12 mo | 50 / 1 mo | 50 / 12 mo |
|---|---:|---:|---:|---:|
| **AWS S3 + CloudFront + Fargate** | **$0.53** | **$1.92** | **$1.33** | **$4.81** |
| — storage | 0.127 | 1.518 | 0.316 | 3.795 |
| — Fargate | 0.165 | 0.165 | 0.411 | 0.411 |
| — CloudFront egress | 0.236 | 0.236 | 0.589 | 0.589 |
| **R2 @ $0.015 + Fargate** | 0.25 | 1.16 | 0.63 | 2.90 |
| **GCP GCS + Cloud Run + $0.12** | 0.71 | 1.92 | 1.82 | 4.80 |

AWS 12-month 50-reel top-model build:

```text
storage  = 50 × 0.275 × 12 × $0.023 = $3.795
compute  = 50 × $0.00823            = $0.411
egress   = 50 × 0.1386 × $0.085     = $0.589
requests ≈                            $0.012
total                               = $4.807
```

#### 4K60 original sensitivity (615 MB/reel, same 720p proxy egress)

```text
AWS 50 reels × 12 mo storage = 50 × 0.615 × 12 × $0.023 = $8.49
+ Fargate $0.41 + CF egress $0.59                       ≈ $9.50 / user-month
```

4K decode is slower than 1080p (not separately benchmarked here); +50% worker time would add ~$0.20, still storage-dominated.

**INR at ₹92.84 / USD** (optional): typical AWS 12-mo Basic **₹57**, Pro **₹143**; top-model AWS 12-mo Basic **₹179**, Pro **₹446**; 4K-heavy Pro **₹882**. — FX: [Pluang mid-market 1 USD = 92.835 INR, 24 Dec 2026](https://pluang.com/en/tools/currency-converter/usd-inr); [Hindu Business Line, rupee close 92.83 on 23 Dec 2026](https://www.thehindubusinessline.com/markets/forex/rupee-ends-1-paisa-lower-at-9283-against-us-dollar/article71848498.ece)

### Inferences

- **Retention, not transcode, is the media bill** after month 1. Twelve months is **12× storage** and **1×** monthly compute/egress.
- At 12-month typical, the three stacks (AWS+CF, GCP, R2+Fargate) sit in a **~$0.39–$1.57** band for 20–50 reels. Architecture choice matters more than the 20-vs-50 gap.
- **Free tiers would zero this out** for a single-digit user beta (CloudFront 1 TB ≈ 28,000 typical 20-reel users of proxy traffic; R2 10 GB-month ≈ 5 typical 20-reel users of storage). They must not be baked into unit economics.
- Two 30 s clips per 60 s reel: **double storage and compute**, egress ≈ 60 s of 3 Mbps proxy (0.0675 GB × 3 plays wait: 22.5 MB × 3 = 67.5 MB) not 2× 30 s plays of unused tails. AWS 20-reel 12-mo would rise from $0.61 to **~$1.2**.
- If local export also **downloads the edit master** (SYSTEM_DESIGN §7.2 does this into OPFS), add `master_GB × $egress` per reel. Typical +37.5 MB, top +120 MB. Assignment says that download is **not billed**; it is a sensitivity, not the base.

### Gaps

- No measured mix of 1080p vs 4K uploads for this product; 4K60 is an outlier case, not a forecast of mix.
- Re-opening old library items (extra proxy plays on retained months) is not in the base tables.
- Always-on API/DB/Redis is excluded and will dwarf these cents until there are many subscribers.

---

## Bandwidth if the editor streams proxies (3 full preview plays; local export download not billed)

### Takeaway

Cloud egress is **three full reads of `preview.mp4` + `audio-preview.m4a` per new reel**. That is **~36 MB typical** and **~139 MB top-model** per reel, or **0.71 GB / 1.78 GB per month** at 20 / 50 typical reels, and **2.77 GB / 6.93 GB** at 20 / 50 top-model. At CloudFront **$0.085/GB** that is **$0.06–$0.15 typical** and **$0.24–$0.59 top-model** per user-month. R2 is **$0**. Range-request counts are hundreds per reel but cost millicents on S3/R2.

### Cited Findings

- Preview uses the ingest proxy, not the original: H.264, ~0.5 s GOP, no B-frames, **~2–4 Mbps**, 540 × 960 vertical; signed range reads from object storage/CDN. — [SYSTEM_DESIGN.md §6.2, §8.2](file:///E:/reel-editor/SYSTEM_DESIGN.md)
- Local export downloads masters into OPFS, then writes MP4 on-device; a completed local export is **not kept in cloud storage**. The assignment for this COGS pass bills **proxy reads only**. — [SYSTEM_DESIGN.md §7.2, §7.4](file:///E:/reel-editor/SYSTEM_DESIGN.md)
- CloudFront US **$0.085/GB** first 10 TB, **1 TB/month free**, **$0.0100 / 10,000 HTTPS GET** in the US; S3→CloudFront free. — [AWS CloudFront Price List 2026-12-18](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudFront/current/index.csv)
- R2 **egress free**; Class B (GetObject) **$0.36 / million**. — [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- GCS internet **$0.12/GiB** first 10 TiB. — [Cloud Storage pricing](https://cloud.google.com/storage/pricing)

**Bytes (assignment: 3 full preview plays).**

```text
typical:  3 × (11.25 + 0.60) = 35.55 MB = 0.03555 GB / reel
top 720p: 3 × (45    + 1.20) = 138.6  MB = 0.1386  GB / reel

Monthly egress_GB = reels × those figures
  Basic 20 typical = 0.711 GB
  Pro   50 typical = 1.778 GB
  Basic 20 top     = 2.772 GB
  Pro   50 top     = 6.930 GB
```

**Dollars (ignore account free tiers).**

| | 20 typical | 50 typical | 20 top | 50 top |
|---|---:|---:|---:|---:|
| CloudFront $0.085/GB | $0.060 | $0.151 | $0.236 | $0.589 |
| S3 internet $0.09/GB | $0.064 | $0.160 | $0.249 | $0.624 |
| GCS $0.12/GiB | $0.085 | $0.213 | $0.333 | $0.832 |
| R2 egress | $0 | $0 | $0 | $0 |

**Request counts (not byte-dominant).**

```text
GOP ≈ 0.5 s → ranges_per_play = duration_s / 0.5
typical 30 s × 3 plays = 180 video Range GETs + 3 audio GETs + ~30 thumb GETs
CloudFront US: 213 / 10,000 × $0.0100 ≈ $0.00021 / reel
S3 GET:        213 / 1,000  × $0.0004 ≈ $0.00009 / reel
R2 Class B:    213 / 1e6    × $0.36   ≈ $0.00008 / reel
```

If the player issues one GET for the whole `preview.mp4` (HTTP/2 or full-object fetch), byte charges are the same and request counts drop to ~6 GET/reel.

**How many users fit in CloudFront’s 1 TB free tier (typical 20-reel users, proxy only):** `1024 / 0.711 ≈ 1,440 users`. Top-model 50-reel: `1024 / 6.93 ≈ 148 users`.

### Inferences

- Scrubbing with a 0.5 s GOP does **not** multiply bytes if the decoder only pulls the GOP around the playhead; 3 *full* plays is a **high** edit-session assumption (a user who scrubs a lot but never plays through might transfer *less* than one full proxy, or *more* if they thrash random GOPs without cache). Using 3 full plays is conservative for a cost floor.
- Browser cache / OPFS of the proxy (SYSTEM_DESIGN local media cache) can drive repeat plays to **zero extra egress**. The 3-play figure assumes a cold or uncached session each time the project is opened, once.
- Signing cookies vs per-object signed URLs does not change GB; it can add extra HEAD/GET for auth refreshes (still millicents).

### Gaps

- No telemetry on real editor session length, cache hit rate, or parallel layer count (up to 4 visual layers could stream **up to 4 proxies at once** if all are video). Four stacked 60 s clips would be 4× proxy bytes during a full play. Not in the base 3-play single-clip model.
- CDN cache hit ratio for *private signed* media is often low (unique URLs). Cloudflare R2/custom domains and CloudFront signed cookies behave differently; not measured.

---

## Top-model compute case vs typical 30 s 1080p30 phone clip

### Takeaway

On a **2 vCPU** software x264 worker, a **60 s 1080p encode at preset medium is ~3 minutes wall** (about **0.3–0.7× realtime**); a **1080p→720p proxy is ~3–4× realtime** (~15–20 s for 60 s). Cost the typical 30 s ingest at **~150 s billed** (**300 vCPU-seconds**, **~$0.004 on Fargate**, **~$0.007 on Cloud Run Jobs**) and the top-model 60 s 1080p60 ingest at **~300 s billed** (**600 vCPU-seconds**, **~$0.008 Fargate**, **~$0.013 Cloud Run**). Hitting SYSTEM_DESIGN’s 90 s master SLO for a 60 s 1080p60 source likely wants **4 vCPU or a faster preset**, not a cheaper 2 vCPU medium encode.

### Cited Findings

- SYSTEM_DESIGN ingest SLO: preview derivatives **p95 ≤ 30 s** for a 60 s 1080p30 H.264 upload; edit master **p95 ≤ 90 s** for transcodes; remux of already-conformant 60 fps sources much faster. Prefers **software x264** for masters. GPU not required for v1. — [SYSTEM_DESIGN.md §2.2, §8.4](file:///E:/reel-editor/SYSTEM_DESIGN.md)
- 2 vCPU cloud VPS (Lighthouse Jakarta, Ubuntu, FFmpeg 6.1), **60 s 1080p30 H.264 8 Mbps source**: libx264 **medium 178–184 s**, **fast 118–121 s**. RAM 2 GB vs 4 GB changed times **< 5%**. HEVC encode (libx265 medium) **~600 s**. — [Tencent Cloud techpedia / Lighthouse benchmark, 16 Aug 2026](https://www.tencentcloud.com/techpedia/146709)
- 2 vCPU GitHub Actions (AMD EPYC 7763 then 9V74): one **1080p H.264 → 720p H.264** software transcode at **3.09× realtime** (7763) and **3.85×** (9V74); ~195% of 200% CPU; ~400 MiB RAM. Source was a noisy 8 Mb/s 1080p test pattern, audio copied. — [selfhostbench Jellyfin lab, Oct–Nov 2026](https://selfhostbench.com/jellyfin-docker-compose/)
- 4 vCPU FFmpeg host, **60 s of 1080p H.264 ~25 Mbps**, preset medium: stay-1080p H.264 **88.8 s (0.67×)**, down-to-720p **51.5 s (1.16×)**; 8 vCPU about 1.9× faster. Same job on 4 vCPU dropped **50.3 s → 29.4 s** from medium to **veryfast**. Source complexity “moves results by roughly 30%.” — [AHosting, 8 Sep 2026](https://www.ahosting.net/blog/ffmpeg-server-requirements/)
- Serverless CPU 4 vCPU / 8 GB, 60 s 1080p: H.264 **fast 13.5 s**, **balanced 21.9 s** (warm). — [KinoPipe, 26 Aug 2026](https://kinopipe.com/benchmarks/ffmpeg-serverless-cpu-vs-gpu)
- Charjit 30 s 1080p60 CRF 18 medium on an M-series laptop: **20.0 s encode** (laptop, not 2 vCPU cloud). — [Charjit](https://charj.it/blog/ffmpeg-crf-vs-bitrate)

**Scaling used for COGS (2 vCPU sequential job + I/O).**

```text
Typical 30 s 1080p30 H.264/HEVC → 1080p60 CRF~18 master + 540p proxy + audio:
  master  ≈ 0.5 × 184 s medium 1080p30     =  92 s   # Tencent 60 s → 184 s
  proxy   ≈ 30 s / 3.5x                     =   9 s   # Jellyfin 1080→720 on 2 vCPU
  audio/peaks/thumbs                        ≈  10 s
  S3 download/upload + pull overhead        ≈  30 s   # assumption, 1-min Fargate min helps
  billed wall                               ≈ 150 s
  vCPU-seconds                              = 150 × 2 = 300
  Fargate $                                 = 150 × 0.000027428 = $0.00411
  Cloud Run $                               = 150 × 0.000044    = $0.00660

Top-model 60 s 1080p60 16 Mbps master + 720p proxy:
  frames vs 30 fps 1080p ≈ 2×; HEVC decode extra
  master  ≈ 180–360 s on 2 vCPU medium; use 180 s   # ~Tencent 60 s 1080p30, 60 fps harder
  proxy   ≈ 60 / 3.5                          =  17 s
  audio + I/O                                 =  40 s
  billed wall                                 ≈ 300 s   # also 5× Fargate 1-min minimum
  vCPU-seconds                                = 600
  Fargate $                                   = $0.00823
  Cloud Run $                                 = $0.01320
```

**vCPU-second comparison (the question’s requested unit).**

| Job | Wall on 2 vCPU | vCPU-seconds | Fargate $ | Cloud Run Jobs $ |
|---|---:|---:|---:|---:|
| Typical 30 s 1080p30 ingest | 150 s | 300 | $0.0041 | $0.0066 |
| Top 60 s 1080p60 ingest | 300 s | 600 | $0.0082 | $0.0132 |
| Tencent 60 s 1080p30 medium only (encode, no I/O) | 184 s | 368 | $0.0050 | $0.0081 |
| Jellyfin 60 s 1080→720p only | ~16–19 s | 32–38 | $0.0005 | $0.0008 |

To **meet the 90 s master SLO** on a 60 s 1080p30 source, the Tencent medium 184 s on 2 vCPU **misses**. Options that stay on list prices: **4 vCPU** (AHosting 88.8 s for 60 s 1080p at 25 Mbps), or **fast/veryfast** preset (Tencent fast 121 s on 2 vCPU; AHosting veryfast 29.4 s on 4 vCPU). 4 vCPU / 8 GB Fargate:

```text
4 × 0.000011244 + 8 × 0.000001235 = $0.000054876 /s
90 s master + 30 s proxy-phase overlap ≈ 120 s billed → $0.0066
```

Similar dollars to the 2 vCPU 300 s top-model path; **latency**, not unit cost, is why you scale out.

### Inferences

- Proxy-first (Phase A) is what makes the 30 s preview SLO plausible on 2 vCPU; the master can lag. Cost both phases.
- HEVC decode of iPhone originals is extra CPU vs H.264 sources; Tencent’s clip was already H.264. Top-model 300 s is a **buffer**, not a measurement of HEVC 1080p60 CRF 16.
- Remux of already-60 fps H.264 would collapse master time toward **I/O + 1-minute Fargate minimum ($0.0016)**. Do not assume every upload remuxes; phones are often 30 fps or VFR HEVC.
- Memory is not the constraint (~0.4 GB observed on 720p transcode). 4 GB is Fargate’s 2 vCPU floor, so you **pay for RAM you barely use**.

### Gaps

- No 2 vCPU benchmark of **vertical 1080×1920**, **CRF 16–18**, **60 fps**, **short-GOP no-B-frame proxy**, and **HEVC input** in one job — the actual ingest. Numbers above compose several studies.
- KinoPipe’s 13.5 s “fast” 1080p on 4 vCPU is much quicker than Tencent/AHosting medium; preset and clip complexity explain the spread. COGS uses the **slower medium** cluster so the floor is not optimistic.
- Worker image-pull time on Fargate (billed) was not measured; 30 s overhead is an assumption inside the 150/300 s walls.

---

## Recommended cost floor so price is at least 5–10× COGS (bootstrapped SaaS)

### Takeaway

**5–10× typical 12-month AWS media COGS is only ~$3–$6 Basic and ~$8–$15 Pro** — too low as a list price, because card fees and shared infra are not in that media number. Using **top-model 12-month AWS COGS × 10** gives a **media-only floor of ~$19 Basic / ~$48 Pro**. For a bootstrapped v1 with local export and 12-month library retention, a practical floor that stays **≥ 10× typical and ≥ 5× top-model**, with slack for 4K originals and two clips per reel, is **Basic $9–12/month** and **Pro $19–29/month** (about **₹840–1,110** and **₹1,760–2,690** at ₹92.84). Do not price Basic below **~$8** if 12-month retention and 4K uploads are in-plan.

### Cited Findings

Media COGS from the tables above (AWS S3 + CloudFront + Fargate, free tiers off, 1 clip/reel):

| Case | Monthly media COGS | ×5 | ×10 |
|---|---:|---:|---:|
| Typical Basic 20, 1-mo retain | $0.18 | $0.92 | $1.84 |
| Typical Basic 20, 12-mo retain | $0.61 | $3.07 | $6.14 |
| Typical Pro 50, 12-mo retain | $1.54 | $7.69 | $15.38 |
| Top-model Basic 20, 12-mo | $1.92 | $9.62 | $19.24 |
| Top-model Pro 50, 12-mo | $4.81 | $24.04 | $48.07 |
| 4K60 original Pro 50, 12-mo | $9.50 | $47.50 | $95.00 |
| R2+$0.015 Fargate typical Basic 12-mo | $0.39 | $1.95 | $3.91 |
| R2+$0.015 Fargate typical Pro 12-mo | $0.98 | $4.89 | $9.79 |

FX: **1 USD = 92.835 INR** mid-market 24 Dec 2026. — [Pluang](https://pluang.com/en/tools/currency-converter/usd-inr)

R2 2027 storage **$0.0185/GB-month** is already public; using it instead of $0.015 raises typical 12-mo Basic media COGS from $0.39 to **$0.46** (still cents). — [R2 pricing / changelog 8 Dec 2026](https://developers.cloudflare.com/changelog/post/2026-12-08-r2-pricing-update/)

### Inferences

- **Cost-plus on typical media alone would underprice the product.** At $9 list, a ~3% + per-charge card fee is already **larger than typical 12-month media COGS**. The 5–10× rule should be applied to a **loaded** COGS (media + allocated API/DB/Redis/observability + payment fees), or the list price must sit on the **top-model / 4K / 2-clip** row, not the 30 s HEVC row.
- Recommended **media-backed floors** (still excluding shared infra):
  - **Keep 12-month retention, allow 1080p60, 1–2 clips:** floor = 10× typical 12-mo AWS Pro for Pro, 10× typical Basic for Basic → **~$6 Basic / ~$15 Pro**, then **round up to $9 / $19** so top-model Basic still clears 5× ($9 > $9.62? **$9 is 4.7× top-model Basic** — slightly under). Prefer **$12 Basic / $24 Pro** if 1080p60 60 s is common.
  - **If 4K originals are in-plan at 12-month retention:** Pro media COGS can hit **~$10**; 5× = **$48**, 10× = **$95**. Either **quota 4K** on Basic, **shorter original retention**, or a higher Pro tier. Do not sell unlimited 4K60 library on a $19 plan if you want 10× on the worst users.
- **v1 local export is the COGS gift.** A GPU render farm at 60 s 1080p60 would add worker time measured in minutes on GPU instances (not priced here; SYSTEM_DESIGN defers it). The floor above **assumes that stays deferred**.
- Stack recommendation for a bootstrap: **R2 (or CloudFront in front of S3)** for proxies so egress does not become the business; **Fargate/Cloud Run Jobs** burst ingest; **lifecycle originals** (e.g. 30–90 days) if you need to hold a $9 Basic. R2’s 2027 storage hike is small relative to 5–10× slack.
- INR packaging: **₹799 / ₹1,499 / ₹2,499** bands sit near $9 / $16 / $27 at 92.84 and remain ≥ 10× typical 12-mo AWS media COGS for 20 / 50 / 50-top.

**Concrete recommendation to carry into pricing:**

| Plan | Reels/mo | Suggested list floor (USD) | 10× typical 12-mo AWS | 5× top-model 12-mo AWS | Notes |
|---|---:|---:|---:|---:|---|
| Basic | 20 | **$9–12** (₹840–1,110) | $6.14 | $9.62 | $12 clears 5× top-model; cap 4K or original retention |
| Pro | 50 | **$19–29** (₹1,760–2,690) | $15.38 | $24.04 | $29 clears 5× top-model and 2-clip typical |

### Gaps

- Shared-infra allocation ($/user for API, Postgres, Redis, auth) was out of scope; it is the main reason not to sell Basic at $3–6.
- Payment-processor schedule was not fetched; treat “fees can exceed typical media COGS” as directional.
- Competitor list prices (CapCut, Descript, Adobe Express) were not part of this pass.
- FX feeds on 24 Dec 2026 disagreed (one flash print near 94.8–95.4). **₹92.84** is the onshore close cluster; if invoicing in INR, pick a bank rate and freeze it, do not treat this as a billing FX.

---

## Assumptions checklist (all labeled)

1. One source clip per reel in base tables; two clips called out as a 2× storage/compute sensitivity.
2. Originals retained for the same period as derivatives (SYSTEM_DESIGN keeps originals).
3. Decimal MB/GB; slightly above AWS/GCP GiB billing.
4. No free tiers, no CUDs, no Spot, no Activate credits.
5. 3 cold full proxy plays per new reel; no extra plays of the 12-month library; no 4-layer simultaneous proxy.
6. Local export MP4 is not stored and not egressed (per assignment). Master download for local export excluded from base, noted as sensitivity.
7. FFmpeg on 2 vCPU / 4 GB; 150 s typical / 300 s top wall including I/O.
8. Proxy 3 Mbps @ 540p typical; 6 Mbps @ 720p top-model (720p is the assignment’s worst case, not v1 spec).
9. FLAC = 50% of 48 kHz 24-bit stereo PCM.
10. USD list prices as of 14–24 Dec 2026 public pages/price lists; R2 $0.015 is the Dec 2026 existing-PAYG rate with $0.0185 announced for 2027.

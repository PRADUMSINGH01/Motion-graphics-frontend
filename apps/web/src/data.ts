export const site = {
  name: "byreel.in",
  tagline: "A browser editor for vertical videos up to 60 seconds.",
  contactEmail: "PLACEHOLDER_EMAIL",
  googleClientId: "PLACEHOLDER_GOOGLE_CLIENT_ID",
  priceStatus: "LIST",
} as const;

export const nav = [
  { href: "/product", label: "Product" },
  { href: "/pricing", label: "Pricing" },
] as const;

export const footerProduct = [
  { href: "/", label: "Home" },
  { href: "/product", label: "Product" },
  { href: "/pricing", label: "Pricing" },
] as const;

export const footerNotes = [
  "Accounts stay in this browser.",
  "Billing is not connected yet.",
  "Export needs desktop Chrome or Edge.",
] as const;

export const outputContract = [
  { label: "Canvas", value: "1080 × 1920, vertical 9:16" },
  { label: "Length", value: "Up to 60 seconds" },
  { label: "Frame rate", value: "30 or 60 fps" },
  { label: "File", value: "MP4, H.264 video, AAC audio" },
  { label: "Where it runs", value: "Desktop Chrome or Edge" },
] as const;

export const workflow = [
  {
    step: "01",
    title: "Bring in the clip",
    body: "Phone video, a still, or a music bed. byreel.in is built around short source files, not a full documentary timeline.",
  },
  {
    step: "02",
    title: "Cut on the timeline",
    body: "Trim, split, stack a title, and set the playhead. The preview is the same frame the export will write.",
  },
  {
    step: "03",
    title: "Export the MP4",
    body: "The file is rendered on the laptop. The first version does not send the timeline to a remote render farm.",
  },
] as const;

export const productIncludes = [
  "Up to four visual layers: video, image, text, and shape",
  "Two audio tracks, with clip gain and fades",
  "Trim, split, move, and undo",
  "Text with fill, stroke, and alignment",
  "Local preview and local MP4 export",
] as const;

export const productDeferred = [
  "Phone and tablet editing",
  "Safari and Firefox export",
  "HDR or 10-bit footage",
  "Speed ramps and reverse",
  "Live collaboration",
] as const;

export interface PricingPlan {
  id: string;
  name: string;
  audience: string;
  priceLabel: string;
  cadence: string;
  features: string[];
  cta: string;
  highlighted?: boolean;
}

export const pricingPlans: PricingPlan[] = [
  {
    id: "basic",
    name: "Basic",
    audience: "20 finished 1080 × 1920 reels a month",
    priceLabel: "$15 / month",
    cadence: "or $144 a year ($12 / month billed annually)",
    features: [
      "20 finished masters a month, counted once per export that succeeds",
      "One personal workspace",
      "60-second vertical projects",
      "Local preview and local MP4 export",
      "Named version history",
    ],
    cta: "Create Basic account",
  },
  {
    id: "pro",
    name: "Pro",
    audience: "50 finished 1080 × 1920 reels a month",
    priceLabel: "$25 / month",
    cadence: "or $228 a year ($19 / month billed annually)",
    highlighted: true,
    features: [
      "50 finished masters a month, counted once per export that succeeds",
      "One personal workspace",
      "60-second vertical projects",
      "Local preview and local MP4 export",
      "Named version history",
    ],
    cta: "Create Pro account",
  },
];

export const launchFilm = {
  src: "/film/launch.mp4",
  poster: "/film/launch.webp",
  posterSm: "/film/launch-sm.webp",
  alt: "byreel.in launch film with titles, motion graphics, and the end card",
  caption: "Launch film. 30 seconds. 1080p.",
} as const;

export const slides = [
  {
    id: "night-street",
    src: "/slides/night-street.mp4",
    poster: "/slides/night-street.webp",
    posterSm: "/slides/night-street-sm.webp",
    alt: "Edited sample reel of a person walking a wet night street, with captions and titles",
    caption: "Night street",
  },
  {
    id: "phone-skate",
    src: "/slides/phone-skate.mp4",
    poster: "/slides/phone-skate.webp",
    posterSm: "/slides/phone-skate-sm.webp",
    alt: "Edited sample reel of hands filming a skateboarder, with captions and titles",
    caption: "Phone capture",
  },
  {
    id: "laptop-desk",
    src: "/slides/laptop-desk.mp4",
    poster: "/slides/laptop-desk.webp",
    posterSm: "/slides/laptop-desk-sm.webp",
    alt: "Edited sample reel of a laptop timeline on a dark desk, with captions and titles",
    caption: "Laptop cut",
  },
  {
    id: "stage-lights",
    src: "/slides/stage-lights.mp4",
    poster: "/slides/stage-lights.webp",
    posterSm: "/slides/stage-lights-sm.webp",
    alt: "Edited sample reel of a concert crowd under stage lights, with captions and titles",
    caption: "Stage lights",
  },
  {
    id: "night-market",
    src: "/slides/night-market.mp4",
    poster: "/slides/night-market.webp",
    posterSm: "/slides/night-market-sm.webp",
    alt: "Edited sample reel of a steaming night market tray, with captions and titles",
    caption: "Night market",
  },
  {
    id: "room-projector",
    src: "/slides/room-projector.mp4",
    poster: "/slides/room-projector.webp",
    posterSm: "/slides/room-projector-sm.webp",
    alt: "Edited sample reel of a vertical video projected on a bedroom wall, with captions and titles",
    caption: "Room playback",
  },
] as const;

export const pricingNotes = [
  "List prices from December 2026 research. Billing is not connected yet. Creating an account stores it in this browser only.",
  "A reel is one finished 1080 × 1920 master up to 60 seconds. Previews and failed exports do not count.",
  "Export needs a supported desktop Chrome or Edge browser. The file is rendered on the laptop, not on a render farm.",
] as const;

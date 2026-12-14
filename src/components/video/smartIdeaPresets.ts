import {
  SUPREMEAI_CAMPAIGN_SPEC,
  normalizeVideoSpec,
  type VideoMusicMood,
  type VideoProjectSpec,
} from './videoScriptSchema';

// বাংলা মন্তব্য: বাংলা সংখ্যা (`০-৯`) রূপান্তর এবং এক লাইনের বাংলা বা ইংরেজি আইডিয়া থেকে ইন্ডাস্ট্রি-সচেতন স্মার্ট স্টোরিবোর্ড জেনারেটর।

export function normalizeBanglaDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => String(ch.charCodeAt(0) - 0x09e6));
}

export function buildSmartIdeaVideoSpec(
  ideaText: string,
  base: VideoProjectSpec = SUPREMEAI_CAMPAIGN_SPEC
): VideoProjectSpec {
  const clean = ideaText.trim();
  const digitNormalized = normalizeBanglaDigits(clean);

  const durMatch = digitNormalized.match(/(\d{1,3})\s*(?:s|sec|seconds?|সেকেন্ড(?:ের)?|সেকেন্ডের)/i);
  const requestedTotal = durMatch ? Math.max(12, Math.min(90, Number(durMatch[1]))) : 28;

  // ডিসকাউন্ট ও দাম বাংলা/ইংরেজি দুই সংখ্যার জন্যই শনাক্ত করা হয়
  const discountMatch = clean.match(/([0-9০-৯]{1,2}%\s*(?:off|ছাড়|ছাড়|ডিসকাউন্ট)?)/i);
  const priceMatch = clean.match(/(?:৳|tk|bdt|\$)\s*[0-9০-৯][0-9০-৯,]*/i);

  const isFoodOrCafe =
    /কফি|ক্যাফে|রেস্টুরেন্ট|খাবার|বার্গার|বিরিয়ানি|বিরিয়ানি|চা|বেকারি|coffee|cafe|restaurant|food|bakery|pizza|burger/i.test(
      clean
    );
  const isEcommerce =
    /শপ|পণ্য|ডিসকাউন্ট|ছাড়|ছাড়|অফার|ফ্যাশন|পোশাক|পাঞ্জাবি|ঘড়ি|গ্যাজেট|অর্ডার|ডেলিভারি|shop|store|product|sale|offer|discount|fashion|gadget|ecommerce/i.test(
      clean
    );
  const isEducation =
    /কোর্স|শিক্ষা|শেখা|টিউটোরিয়াল|টিউটোরিয়াল|ক্লাস|স্কিল|একাডেমি|পরীক্ষা|course|learn|academy|tutorial|education|skill|class/i.test(
      clean
    );

  const brandQuoteMatch = clean.match(/["'“”‘’]([^"'“”‘’]{2,28})["'“”‘’]/);
  const brandWordMatch = clean.match(
    /(?:for|brand|shop|cafe|app|ব্র্যান্ড|শপ|ক্যাফে|অ্যাপ|প্রতিষ্ঠান)\s+([A-Za-z0-9\u0980-\u09FF_-]{2,24})/i
  );
  const inferredBrand = brandQuoteMatch
    ? brandQuoteMatch[1].trim()
    : brandWordMatch
      ? brandWordMatch[1].trim()
      : isFoodOrCafe
        ? 'AROMA CAFE'
        : isEcommerce
          ? 'STYLE MART'
          : isEducation
            ? 'SKILL ACADEMY'
            : base.brandName || 'SUPREMEAI';

  const palette = isFoodOrCafe
    ? { accent: '#f59e0b', secondary: '#fb7185', mood: 'warm' as const }
    : isEcommerce
      ? { accent: '#f43f5e', secondary: '#f97316', mood: 'upbeat' as const }
      : isEducation
        ? { accent: '#10b981', secondary: '#06b6d4', mood: 'corporate' as const }
        : { accent: '#38bdf8', secondary: '#818cf8', mood: 'cinematic' as const };

  const musicMood: VideoMusicMood =
    palette.mood === 'warm'
      ? 'calm'
      : palette.mood === 'upbeat'
        ? 'upbeat'
        : palette.mood === 'corporate'
          ? 'corporate'
          : 'cinematic';

  const perScene = Math.max(3, Number((requestedTotal / 4).toFixed(1)));
  const shortTopic = clean.replace(/\s+/g, ' ').slice(0, 68);

  if (isFoodOrCafe) {
    return normalizeVideoSpec({
      ...base,
      brandName: inferredBrand.toUpperCase(),
      campaignTitle: `${inferredBrand} — ${shortTopic}`,
      sloganPrimary: 'FRESHLY CRAFTED EVERY DAY.',
      sloganSecondary: 'TASTE THE WARMTH.',
      musicMood,
      scenes: [
        {
          id: 'scene-1',
          title: '01. আকর্ষণীয় শুরু (Hook)',
          startSec: 0,
          endSec: perScene,
          visualMode: 'product-showcase',
          badgeText: 'FRESH & ARTISANAL',
          headline: 'CRAVING REAL FLAVOR?',
          subHeadline: shortTopic,
          voiceoverBn:
            'ব্যস্ত দিনের মাঝে এক কাপ তাজা স্বাদ আর উষ্ণ পরিবেশের খোঁজ করছেন? আপনার প্রিয় মুহূর্তগুলোকে আরও বিশেষ করে তুলতে আমরা আছি আপনার পাশে।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: false,
        },
        {
          id: 'scene-2',
          title: '02. বিশেষত্ব ও মান',
          startSec: perScene,
          endSec: perScene * 2,
          visualMode: 'educational-explainer',
          qualifier: 'SIGNATURE EXPERIENCE',
          headline: `WELCOME TO ${inferredBrand.toUpperCase()}`,
          keywords: ['100% PREMIUM INGREDIENTS', 'FRESHLY PREPARED', 'COZY AMBIENCE'],
          voiceoverBn:
            'বাছাইকৃত সেরা উপাদান, নিখুঁত প্রস্তুতপ্রণালী আর মনোরম পরিবেশ—প্রতিটি স্বাদে পাবেন খাঁটি মানের নিশ্চয়তা।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: true,
        },
        {
          id: 'scene-3',
          title: '03. কাস্টমার ভালোবাসা ও অফার',
          startSec: perScene * 2,
          endSec: perScene * 3,
          visualMode: discountMatch ? 'promo-offer' : 'testimonial-quote',
          badgeText: discountMatch ? discountMatch[1].toUpperCase() : 'CUSTOMER FAVORITE ★ 4.9',
          priceBadge: priceMatch ? priceMatch[0] : undefined,
          headline: discountMatch ? 'SPECIAL LIMITED OFFER' : 'LOVED BY EVERY GUEST',
          subHeadline: 'QUALITY YOU CAN TASTE IN EVERY BITE',
          voiceoverBn: discountMatch
            ? `এখন চলছে বিশেষ ${discountMatch[1]} অফার! প্রিয়জনদের নিয়ে আজই উপভোগ করুন আমাদের সিগনেচার আইটেমগুলো।`
            : 'হাজারো অতিথির আস্থা ও ভালোবাসায় আমাদের প্রতিটি পরিবেশন হয়ে ওঠে অনন্য ও স্মরণীয়।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: false,
        },
        {
          id: 'scene-4',
          title: '04. আমন্ত্রণ (Call To Action)',
          startSec: perScene * 3,
          endSec: perScene * 4,
          visualMode: 'promo-offer',
          headline: inferredBrand.toUpperCase(),
          subHeadline: 'VISIT US OR ORDER ONLINE TODAY',
          ctaPrimary: 'ORDER NOW / VISIT TODAY',
          ctaSecondary: 'INBOX FOR RESERVATION',
          voiceoverBn: 'তাহলে আর দেরি কেন? আজই চলে আসুন অথবা অনলাইনে অর্ডার করে উপভোগ করুন দারুণ স্বাদ!',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: true,
        },
      ],
    });
  }

  if (isEcommerce) {
    return normalizeVideoSpec({
      ...base,
      brandName: inferredBrand.toUpperCase(),
      campaignTitle: `${inferredBrand} — ${shortTopic}`,
      sloganPrimary: 'PREMIUM QUALITY. UNBEATABLE VALUE.',
      sloganSecondary: 'FAST DELIVERY NATIONWIDE.',
      musicMood,
      scenes: [
        {
          id: 'scene-1',
          title: '01. প্রোডাক্ট হুক (Hook)',
          startSec: 0,
          endSec: perScene,
          visualMode: 'product-showcase',
          badgeText: discountMatch ? discountMatch[1].toUpperCase() : 'NEW ARRIVAL',
          priceBadge: priceMatch ? priceMatch[0] : undefined,
          headline: 'UPGRADE YOUR LIFESTYLE',
          subHeadline: shortTopic,
          voiceoverBn:
            'সেরা মানের অরিজিনাল পণ্য খুঁজছেন সাশ্রয়ী দামে? আপনার প্রতিদিনের স্টাইল ও প্রয়োজনকে আরও আধুনিক করতে এসেছে দারুণ কালেকশন!',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: false,
        },
        {
          id: 'scene-2',
          title: '02. মূল ফিচারসমূহ',
          startSec: perScene,
          endSec: perScene * 2,
          visualMode: 'educational-explainer',
          qualifier: 'WHY CUSTOMERS LOVE IT',
          headline: 'BUILT FOR EXCELLENCE',
          keywords: ['100% AUTHENTIC PRODUCT', 'PREMIUM FINISH & DURABILITY', 'CASH ON DELIVERY'],
          voiceoverBn:
            'শতভাগ অরিজিনাল কোয়ালিটি, আকর্ষণীয় ডিজাইন এবং সারা দেশে দ্রুত হোম ডেলিভারি—কেনাকাটা হোক একদম নিশ্চিন্তে।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: true,
        },
        {
          id: 'scene-3',
          title: '03. স্পেশাল অফার',
          startSec: perScene * 2,
          endSec: perScene * 3,
          visualMode: 'promo-offer',
          badgeText: discountMatch ? discountMatch[1].toUpperCase() : 'LIMITED STOCK OFFER',
          priceBadge: priceMatch ? priceMatch[0] : undefined,
          headline: discountMatch
            ? `FLAT ${discountMatch[1].toUpperCase()}`
            : 'EXCLUSIVE DEAL TODAY',
          subHeadline: 'EASY RETURN · VERIFIED QUALITY',
          voiceoverBn: discountMatch
            ? `সীমিত সময়ের জন্য পাচ্ছেন বিশেষ ${discountMatch[1]} ছাড়! স্টক শেষ হওয়ার আগেই আপনার পছন্দের পণ্যটি বেছে নিন।`
            : 'সীমিত স্টকে চলছে আকর্ষণীয় প্রমোশনাল অফার! পণ্য হাতে পেয়ে দেখে মূল্য পরিশোধের সুবিধা তো থাকছেই।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: false,
        },
        {
          id: 'scene-4',
          title: '04. অর্ডার কল-টু-অ্যাকশন',
          startSec: perScene * 3,
          endSec: perScene * 4,
          visualMode: 'product-showcase',
          headline: 'ORDER YOURS NOW',
          subHeadline: `${inferredBrand.toUpperCase()} · NATIONWIDE DELIVERY`,
          ctaPrimary: 'SHOP NOW / MESSAGE US',
          ctaSecondary: 'CASH ON DELIVERY AVAILABLE',
          voiceoverBn: 'দেরি না করে এক্ষুনি ইনবক্স করুন অথবা ওয়েবসাইট থেকে অর্ডার কনফার্ম করুন!',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: true,
        },
      ],
    });
  }

  if (isEducation) {
    return normalizeVideoSpec({
      ...base,
      brandName: inferredBrand.toUpperCase(),
      campaignTitle: `${inferredBrand} — ${shortTopic}`,
      sloganPrimary: 'LEARN PRACTICAL SKILLS.',
      sloganSecondary: 'BUILD YOUR FUTURE CAREER.',
      musicMood,
      scenes: [
        {
          id: 'scene-1',
          title: '01. ক্যারিয়ার হুক (Hook)',
          startSec: 0,
          endSec: perScene,
          visualMode: 'educational-explainer',
          badgeText: 'SKILL & CAREER GROWTH',
          headline: 'MASTER REAL-WORLD SKILLS',
          subHeadline: shortTopic,
          voiceoverBn:
            'সঠিক গাইডলাইন আর বাস্তবমুখী দক্ষতার অভাবে ক্যারিয়ারে পিছিয়ে পড়ছেন? এবার সময় এসেছে নিজেকে নতুনভাবে প্রস্তুত করার!',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: false,
        },
        {
          id: 'scene-2',
          title: '02. কোর্স রোডম্যাপ',
          startSec: perScene,
          endSec: perScene * 2,
          visualMode: 'educational-explainer',
          qualifier: 'STRUCTURED LEARNING PATH',
          headline: 'LEARN STEP BY STEP',
          keywords: ['LIVE MENTORSHIP', 'HANDS-ON PROJECTS', 'CAREER SUPPORT & CERTIFICATE'],
          voiceoverBn:
            'প্রজেক্ট-ভিত্তিক সহজ পাঠ্যক্রম, অভিজ্ঞ মেন্টরদের সরাসরি সহায়তা এবং ক্যারিয়ার গাইডলাইন—সবকিছু পাবেন এক জায়গায়।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: true,
        },
        {
          id: 'scene-3',
          title: '03. শিক্ষার্থীদের সাফল্য',
          startSec: perScene * 2,
          endSec: perScene * 3,
          visualMode: 'testimonial-quote',
          badgeText: 'TRUSTED BY LEARNERS',
          priceBadge: priceMatch ? priceMatch[0] : undefined,
          headline: 'PROVEN LEARNING OUTCOMES',
          subHeadline: 'FROM BEGINNER TO CONFIDENT PROFESSIONAL',
          voiceoverBn:
            'হাজারো শিক্ষার্থী ইতোমধ্যে বাস্তব প্রজেক্টে কাজ শিখে নিজেদের দক্ষতা ও আত্মবিশ্বাস বহুগুণ বাড়িয়ে নিয়েছেন।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: false,
        },
        {
          id: 'scene-4',
          title: '04. এনরোলমেন্ট CTA',
          startSec: perScene * 3,
          endSec: perScene * 4,
          visualMode: 'promo-offer',
          badgeText: discountMatch ? discountMatch[1].toUpperCase() : 'ADMISSION OPEN',
          headline: 'ENROLL IN THE NEXT BATCH',
          subHeadline: inferredBrand.toUpperCase(),
          ctaPrimary: 'ENROLL NOW',
          ctaSecondary: 'LIMITED SEATS AVAILABLE',
          voiceoverBn: 'সিট সংখ্যা সীমিত! আজই রেজিস্ট্রেশন করুন এবং আপনার দক্ষতার নতুন যাত্রা শুরু করুন।',
          accentHex: palette.accent,
          secondaryHex: palette.secondary,
          showBrandEmblem: true,
        },
      ],
    });
  }

  const rawSentences = clean
    .split(/[\n।!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  return normalizeVideoSpec({
    ...base,
    brandName: inferredBrand.toUpperCase(),
    campaignTitle: `${inferredBrand.toUpperCase()} — ${shortTopic}`,
    musicMood,
    scenes: [
      {
        id: 'scene-1',
        title: '01. The Hook',
        startSec: 0,
        endSec: perScene,
        visualMode: 'fragmented-convergence',
        badgeText: 'NEXT-GEN SOLUTION',
        headline:
          shortTopic.length <= 36 ? shortTopic.toUpperCase() : 'READY FOR SOMETHING BETTER?',
        subHeadline: shortTopic,
        voiceoverBn:
          rawSentences[0] ||
          `${shortTopic} — আপনার প্রতিদিনের কাজ ও অভিজ্ঞতাকে আরও দ্রুত, সহজ এবং স্মার্ট করতে আমরা প্রস্তুত।`,
        accentHex: palette.accent,
        secondaryHex: palette.secondary,
        showBrandEmblem: false,
      },
      {
        id: 'scene-2',
        title: '02. Core Solution',
        startSec: perScene,
        endSec: perScene * 2,
        visualMode: 'neural-genesis',
        headline: `INTRODUCING ${inferredBrand.toUpperCase()}`,
        subHeadline: 'SMART · RELIABLE · MODERN',
        voiceoverBn:
          rawSentences[1] ||
          `পরিচিত হোন ${inferredBrand}-এর সাথে—যেখানে আধুনিক প্রযুক্তি ও নির্ভরযোগ্য সমাধান মেলে এক জায়গায়।`,
        accentHex: '#22d3ee',
        secondaryHex: '#3b82f6',
        showBrandEmblem: true,
      },
      {
        id: 'scene-3',
        title: '03. Key Highlights',
        startSec: perScene * 2,
        endSec: perScene * 3,
        visualMode: 'educational-explainer',
        qualifier: 'KEY ADVANTAGES',
        headline: 'WHY CHOOSE US',
        keywords: ['PREMIUM QUALITY', 'SEAMLESS EXPERIENCE', 'DEDICATED SUPPORT'],
        voiceoverBn:
          rawSentences[2] ||
          'দ্রুত সেবা, সেরা মান এবং কার্যকর সমাধান—সবকিছুই সাজানো হয়েছে আপনার বাস্তব প্রয়োজনের কথা মাথায় রেখে।',
        accentHex: '#60a5fa',
        secondaryHex: '#818cf8',
        showBrandEmblem: false,
      },
      {
        id: 'scene-4',
        title: '04. Call To Action',
        startSec: perScene * 3,
        endSec: perScene * 4,
        visualMode: 'global-finale',
        headline: inferredBrand.toUpperCase(),
        subHeadline: 'EXPERIENCE THE DIFFERENCE TODAY',
        ctaPrimary: 'GET STARTED NOW',
        ctaSecondary: 'CONTACT US TODAY',
        voiceoverBn: rawSentences[3] || 'দেরি না করে আজই যুক্ত হোন এবং নতুন সম্ভাবনার অভিজ্ঞতা নিন।',
        accentHex: palette.accent,
        secondaryHex: '#a78bfa',
        showBrandEmblem: true,
      },
    ],
  });
}

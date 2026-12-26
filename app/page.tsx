import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { RITUALS } from "@/content/rituals";
import { TAROT_SPREADS } from "@/content/tarot";
import { PROBLEM_HUBS } from "@/content/problems";
import { getCorrespondenceBySlug } from "@/content/correspondences";
import { EmailSignup } from "@/components/EmailSignup";
import { TrackedLink } from "@/components/TrackedLink";
import {
  CelestialDivider,
  TarotCornerFlourish,
  FourPointStar,
  MoonPhaseRibbon,
} from "@/components/OrnateFrames";
import { ArrowRight, Sparkles, Compass } from "lucide-react";

export const metadata: Metadata = {
  title: {
    absolute: "Witchr — Witchcraft for Modern Problems",
  },
  description:
    "Practical rituals, diagnostic tarot spreads, sigils, and modern witchcraft tools for protection, money, confidence, love, letting go, and direction.",
  alternates: {
    canonical: "https://www.witchr.com",
  },
  openGraph: {
    title: "Witchr — Witchcraft for Modern Problems",
    description:
      "Practical rituals, diagnostic tarot spreads, sigils, and modern witchcraft tools for real life.",
    url: "https://www.witchr.com",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Witchr — Witchcraft for Modern Problems",
    description:
      "Practical rituals, diagnostic tarot spreads, sigils, and modern witchcraft tools for real life.",
  },
};

export default function HomePage() {
  const featuredRitual =
    RITUALS.find((r) => r.slug === "cut-the-cord") || RITUALS[0];

  const libraryArticles = [
    {
      item: getCorrespondenceBySlug("coffee"),
      fallbackTitle: "Coffee in Witchcraft",
      fallbackHref: "/ingredients/coffee",
      fallbackDesc:
        "Focus, momentum, and practical prosperity anchored in daily ritual.",
      fallbackImg: "/images/coffee-witchcraft-hero.webp",
    },
    {
      item: getCorrespondenceBySlug("blue"),
      fallbackTitle: "Blue Candle Meaning",
      fallbackHref: "/candles/blue",
      fallbackDesc:
        "Calm, honest communication, and emotional clarity without heat.",
      fallbackImg: "/images/blue-candle-witchcraft-hero.webp",
    },
    {
      item: getCorrespondenceBySlug("rosemary"),
      fallbackTitle: "Rosemary in Witchcraft",
      fallbackHref: "/herbs/rosemary",
      fallbackDesc:
        "Boundary protection, space cleansing, and mental clarity.",
      fallbackImg: "/images/rosemary-witchcraft-hero.webp",
    },
  ];

  const categoryTiles = [
    {
      title: "Herbs",
      href: "/herbs",
      description: "Meanings, uses, and botanical correspondences.",
      image: "/images/thyme-witchcraft-hero.webp",
      alt: "Purple and black screenprint illustration of a tied botanical herb bundle within a halftone crescent halo",
    },
    {
      title: "Candles",
      href: "/candles",
      description: "Colors, intentions, and practical flame rituals.",
      image: "/images/black-candle-witchcraft-hero.webp",
      alt: "Purple and black screenprint illustration of a burning ceremonial candle",
    },
    {
      title: "Crystals",
      href: "/crystals",
      description: "Properties, grounding anchors, and everyday uses.",
      image: "/images/amethyst-witchcraft-specimen.webp",
      alt: "Purple and black screenprint illustration of an amethyst crystal cluster",
    },
    {
      title: "Rituals",
      href: "/rituals",
      description: "Step-by-step practices for real-world friction.",
      image: "/images/rituals-category-tile.webp",
      alt: "Purple and black screenprint illustration of a ritual cauldron with rising smoke",
    },
  ];

  const reflectiveQuestions = [
    {
      slug: "why-am-i-stuck",
      spread: TAROT_SPREADS.find((s) => s.slug === "why-am-i-stuck"),
      fallbackTitle: "Why am I stuck?",
      image: "/images/tarot-why-am-i-stuck.webp",
      alt: "Purple and black screenprint illustration of a raven silhouetted against a crescent moon",
    },
    {
      slug: "what-am-i-avoiding",
      spread: TAROT_SPREADS.find((s) => s.slug === "what-am-i-avoiding"),
      fallbackTitle: "What am I avoiding?",
      image: "/images/tarot-what-am-i-avoiding.webp",
      alt: "Purple and black screenprint illustration of a glowing lantern illuminating darkness",
    },
    {
      slug: "should-i-let-this-go",
      spread: TAROT_SPREADS.find((s) => s.slug === "should-i-let-this-go"),
      fallbackTitle: "Should I let this go?",
      image: "/images/tarot-should-i-let-this-go.webp",
      alt: "Purple and black screenprint illustration of a winding path beneath a moon",
    },
  ];

  return (
    <div className="space-y-20 md:space-y-28">
      {/* 1. HERO SECTION */}
      <section className="relative pt-8 md:pt-14 pb-12 md:pb-16 overflow-hidden border-b border-border-subtle">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            {/* Left Hero Narrative */}
            <div className="lg:col-span-6 space-y-5 sm:space-y-6 text-center lg:text-left">
              <p className="text-[11px] sm:text-xs font-mono uppercase tracking-ceremonial text-lavender-moon">
                The Modern Witch’s Companion
              </p>

              <h1 className="text-4xl sm:text-5xl md:text-6xl font-display font-bold text-bone tracking-wide leading-[1.08]">
                Witchcraft for Modern Problems.
              </h1>

              <p className="text-base sm:text-lg text-bone-muted font-sans max-w-xl mx-auto lg:mx-0 leading-relaxed">
                Practical magic, everyday rituals, and grounded correspondence guides for real life. Start with what’s actually in front of you.
              </p>

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3.5">
                <Link
                  href="/library"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-surface-elevated hover:bg-surface-hover text-lavender-light border border-border-ornate hover:border-lavender font-mono text-xs uppercase tracking-ceremonial font-semibold transition-colors min-h-[48px]"
                >
                  <Sparkles className="w-4 h-4 text-lavender-moon" />
                  <span>Explore the Library</span>
                </Link>
                <Link
                  href="/rituals"
                  className="w-full sm:w-auto inline-flex items-center justify-center px-7 py-3.5 rounded-xl bg-surface hover:bg-surface-elevated border border-border text-bone font-mono text-xs uppercase tracking-ceremonial transition-colors min-h-[48px]"
                >
                  Browse Rituals
                </Link>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-center lg:justify-start gap-x-4 gap-y-1.5 text-xs font-mono text-bone-dim">
                <span className="inline-flex items-center gap-1.5">
                  <FourPointStar className="w-2.5 h-2.5 text-lavender-dim" />
                  <span>Real Practices</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <FourPointStar className="w-2.5 h-2.5 text-lavender-dim" />
                  <span>Modern Guidance</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <FourPointStar className="w-2.5 h-2.5 text-lavender-dim" />
                  <span>No Gatekeeping</span>
                </span>
              </div>
            </div>

            {/* Right Hero Witch Artwork */}
            <div className="lg:col-span-6 flex justify-center lg:justify-end">
              <div className="relative w-full max-w-[340px] sm:max-w-[400px] lg:max-w-[460px] aspect-[3/4] overflow-hidden mix-blend-lighten">
                <Image
                  src="/images/witchr-homepage-hero.webp"
                  alt="Purple and black screenprint illustration of a serene modern occult witch figure with perched raven, crescent moon, and sacred geometry"
                  fill
                  priority
                  sizes="(max-width: 640px) 85vw, (max-width: 1024px) 400px, 460px"
                  className="object-cover object-center"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background/30 opacity-80 pointer-events-none" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. THE SANCTUM — TAROT FEATURE */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8" aria-labelledby="sanctum-feature-heading">
        <div className="tarot-frame p-6 sm:p-10 lg:p-12 rounded-2xl relative overflow-hidden">
          <div className="absolute top-3 left-3 pointer-events-none opacity-45">
            <TarotCornerFlourish className="w-5 h-5 text-lavender-moon" />
          </div>
          <div className="absolute top-3 right-3 pointer-events-none opacity-45 rotate-90">
            <TarotCornerFlourish className="w-5 h-5 text-lavender-moon" />
          </div>
          <div className="absolute bottom-3 left-3 pointer-events-none opacity-45 -rotate-90">
            <TarotCornerFlourish className="w-5 h-5 text-lavender-moon" />
          </div>
          <div className="absolute bottom-3 right-3 pointer-events-none opacity-45 180">
            <TarotCornerFlourish className="w-5 h-5 text-lavender-moon" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center relative z-10">
            {/* Left Half: Fanned Existing Witchr Tarot Artwork (~20% larger) */}
            <div className="lg:col-span-6 flex items-center justify-center py-4 sm:py-6">
              <div className="relative w-full max-w-[520px] h-[290px] sm:h-[370px] flex items-center justify-center">
                {/* Left Card: The High Priestess */}
                <div className="relative w-[156px] sm:w-[198px] aspect-[2/3] -rotate-12 -mr-10 sm:-mr-12 translate-y-2 rounded-xl overflow-hidden border border-border-ornate shadow-card bg-black">
                  <Image
                    src="/images/sanctum/tarot/the-high-priestess.webp"
                    alt="The High Priestess tarot card in Witchr purple and black screenprint style"
                    fill
                    sizes="(max-width: 640px) 156px, 198px"
                    className="object-cover"
                  />
                </div>
                {/* Center Card: The Moon */}
                <div className="relative w-[174px] sm:w-[222px] aspect-[2/3] z-20 -translate-y-2 rounded-xl overflow-hidden border border-lavender/60 shadow-card-tarot bg-black">
                  <Image
                    src="/images/sanctum/tarot/the-moon.webp"
                    alt="The Moon tarot card in Witchr purple and black screenprint style"
                    fill
                    sizes="(max-width: 640px) 174px, 222px"
                    className="object-cover"
                  />
                </div>
                {/* Right Card: The Star */}
                <div className="relative w-[156px] sm:w-[198px] aspect-[2/3] rotate-12 -ml-10 sm:-ml-12 translate-y-2 rounded-xl overflow-hidden border border-border-ornate shadow-card bg-black">
                  <Image
                    src="/images/sanctum/tarot/the-star.webp"
                    alt="The Star tarot card in Witchr purple and black screenprint style"
                    fill
                    sizes="(max-width: 640px) 156px, 198px"
                    className="object-cover"
                  />
                </div>
              </div>
            </div>

            {/* Right Half: Sanctum Invitation */}
            <div className="lg:col-span-6 space-y-5 text-center lg:text-left">
              <div className="flex items-center justify-center lg:justify-start gap-2 text-xs font-mono uppercase tracking-ceremonial text-lavender-moon">
                <FourPointStar className="w-3 h-3" />
                <span>The Sanctum</span>
                <FourPointStar className="w-3 h-3" />
              </div>

              <h2
                id="sanctum-feature-heading"
                className="text-3xl sm:text-4xl md:text-5xl font-display font-semibold text-bone tracking-wide leading-tight"
              >
                Get Your Tarot Reading
              </h2>

              <p className="text-base sm:text-lg text-bone-muted font-sans leading-relaxed max-w-xl mx-auto lg:mx-0">
                Draw your daily card, explore a three-card reading, or step inside the Sanctum for a more personal experience.
              </p>

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3.5">
                <TrackedLink
                  href="/sanctum/tarot"
                  eventName="tarot_cta_click"
                  eventProps={{
                    cta_location: "sanctum_feature",
                    destination: "/sanctum/tarot",
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-[#231442] hover:bg-[#2d1a54] text-bone border border-lavender/70 hover:border-lavender shadow-glow-purple font-mono text-xs uppercase tracking-ceremonial font-semibold transition-colors min-h-[48px]"
                >
                  <Sparkles className="w-3.5 h-3.5 text-lavender-moon" />
                  <span>Get Your Reading</span>
                </TrackedLink>
                <TrackedLink
                  href="/sanctum/chamber"
                  eventName="tarot_cta_click"
                  eventProps={{
                    cta_location: "sanctum_feature",
                    destination: "/sanctum/chamber",
                  }}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-surface hover:bg-surface-elevated border border-border text-bone font-mono text-xs uppercase tracking-ceremonial transition-colors min-h-[48px]"
                >
                  <span>Enter the Sanctum</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </TrackedLink>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. WHAT'S CALLING YOU? (4 Illustrated Tiles + Compact Intent & Library Links) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8" aria-labelledby="calling-heading">
        <div className="text-center max-w-2xl mx-auto space-y-3 mb-10">
          <div className="flex items-center justify-center gap-4">
            <span className="h-px w-10 sm:w-16 bg-border-highlight" aria-hidden="true" />
            <h2
              id="calling-heading"
              className="text-2xl sm:text-4xl font-display font-semibold text-bone tracking-wide"
            >
              What’s Calling You?
            </h2>
            <span className="h-px w-10 sm:w-16 bg-border-highlight" aria-hidden="true" />
          </div>
          <p className="text-bone-muted text-sm sm:text-base font-sans">
            Explore core tools, ingredients, and practices. Real magic for real life.
          </p>
        </div>

        {/* Four Prominent Visual Tiles (2-col on mobile, 4-col on desktop) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {categoryTiles.map((tile) => (
            <Link
              key={tile.href}
              href={tile.href}
              className="tarot-frame group overflow-hidden flex flex-col justify-between p-4 sm:p-5 text-center"
            >
              <div className="relative w-full aspect-[4/3] overflow-hidden mb-3 mix-blend-lighten">
                <Image
                  src={tile.image}
                  alt={tile.alt}
                  fill
                  sizes="(max-width: 640px) 45vw, (max-width: 1024px) 45vw, 280px"
                  className="object-cover object-center group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface to-transparent pointer-events-none" />
              </div>
              <div className="space-y-1.5 flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="font-display text-lg sm:text-xl font-bold text-bone group-hover:text-lavender-light transition-colors tracking-wide">
                    {tile.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-bone-muted mt-1 leading-relaxed font-sans">
                    {tile.description}
                  </p>
                </div>
                <span className="inline-flex items-center justify-center gap-1 pt-3 text-xs font-mono text-lavender group-hover:text-lavender-light">
                  <span>Explore</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                </span>
              </div>
            </Link>
          ))}
        </div>

        {/* Compact Intent Hubs & Secondary Library Navigation */}
        <div className="mt-8 pt-6 border-t border-border-subtle flex flex-col items-center gap-4">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-ceremonial text-bone-dim mr-1">
              By Intent:
            </span>
            {PROBLEM_HUBS.map((hub) => (
              <Link
                key={hub.slug}
                href={`/${hub.slug}`}
                className="px-3 py-1.5 rounded-lg bg-surface hover:bg-surface-elevated border border-border-subtle hover:border-lavender/50 text-xs font-mono text-bone-muted hover:text-lavender-light transition-colors"
              >
                {hub.title}
              </Link>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-mono text-bone-dim">
            <Link href="/ingredients" className="hover:text-lavender-light transition-colors">
              Ingredients
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/correspondences" className="hover:text-lavender-light transition-colors">
              Correspondences
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/grimoire" className="hover:text-lavender-light transition-colors">
              Beginner Grimoire
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/sigils" className="hover:text-lavender-light transition-colors">
              Sigil Gallery
            </Link>
            <span aria-hidden="true">·</span>
            <Link href="/spell-finder" className="hover:text-lavender-light transition-colors inline-flex items-center gap-1">
              <Compass className="w-3 h-3 text-lavender-moon" />
              <span>Spell Finder</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 4. FEATURED RITUAL (Single Editorial Feature) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8" aria-labelledby="featured-ritual-heading">
        <div className="tarot-frame p-6 sm:p-10 lg:p-12 rounded-2xl relative overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-5">
              <div className="relative w-full aspect-[16/10] overflow-hidden mix-blend-lighten">
                <Image
                  src="/images/cut-the-cord-witchcraft-hero.webp"
                  alt="Purple and black screenprint illustration of two frayed cord ends pulling apart"
                  fill
                  sizes="(max-width: 1024px) 90vw, 460px"
                  className="object-cover object-center"
                />
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4 text-center lg:text-left">
              <span className="text-xs font-mono uppercase tracking-ceremonial text-lavender-moon inline-flex items-center gap-1.5">
                <FourPointStar className="w-2.5 h-2.5" />
                <span>Featured Ritual</span>
              </span>

              <h2
                id="featured-ritual-heading"
                className="text-3xl sm:text-4xl font-display font-semibold text-bone tracking-wide"
              >
                {featuredRitual.title}
              </h2>

              <p className="text-base text-bone-muted font-sans leading-relaxed max-w-2xl mx-auto lg:mx-0">
                {featuredRitual.hook} {featuredRitual.purpose}
              </p>

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-4">
                <Link
                  href={`/rituals/${featuredRitual.slug}`}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-xl bg-surface-elevated hover:bg-surface-hover text-lavender-light border border-border-ornate hover:border-lavender font-mono text-xs uppercase tracking-ceremonial font-semibold transition-colors min-h-[48px]"
                >
                  <span>Try the Ritual</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
                <Link
                  href="/rituals"
                  className="text-xs font-mono uppercase tracking-wideDisplay text-bone-dim hover:text-lavender-light transition-colors py-2 min-h-[44px] inline-flex items-center"
                >
                  Browse Full Ritual Library →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. FROM THE WITCHR LIBRARY (3-Column Illustrated Articles) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8" aria-labelledby="library-articles-heading">
        <div className="text-center max-w-2xl mx-auto space-y-2 mb-10">
          <div className="flex items-center justify-center gap-4">
            <span className="h-px w-10 sm:w-16 bg-border-highlight" aria-hidden="true" />
            <h2
              id="library-articles-heading"
              className="text-2xl sm:text-4xl font-display font-semibold text-bone tracking-wide"
            >
              From the Witchr Library
            </h2>
            <span className="h-px w-10 sm:w-16 bg-border-highlight" aria-hidden="true" />
          </div>
          <p className="text-bone-muted text-sm sm:text-base font-sans">
            Recent guides, correspondences, and deep dives from the archives.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {libraryArticles.map(({ item, fallbackTitle, fallbackHref, fallbackDesc, fallbackImg }) => {
            const href = item ? `/${item.routePrefix}/${item.slug}` : fallbackHref;
            const title = item ? item.h1 || `${item.name} in Witchcraft` : fallbackTitle;
            const description = item ? item.oneLiner : fallbackDesc;
            const imageSrc = item?.heroImage?.src || fallbackImg;
            const imageAlt = item?.heroImage?.alt || title;

            return (
              <article
                key={href}
                className="tarot-frame group overflow-hidden flex flex-col justify-between p-5 sm:p-6"
              >
                <div>
                  <div className="relative w-full aspect-[16/10] overflow-hidden mb-3 mix-blend-lighten">
                    <Image
                      src={imageSrc}
                      alt={imageAlt}
                      fill
                      sizes="(max-width: 768px) 90vw, 380px"
                      className="object-cover object-center group-hover:scale-105 transition-transform duration-500"
                    />
                    <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface to-transparent pointer-events-none" />
                  </div>
                  <h3 className="font-display text-lg sm:text-xl font-bold text-bone group-hover:text-lavender-light transition-colors leading-snug">
                    <Link href={href} className="focus:outline-none focus:underline">
                      {title}
                    </Link>
                  </h3>
                  <p className="text-xs sm:text-sm text-bone-muted mt-2 leading-relaxed font-sans line-clamp-2">
                    {description}
                  </p>
                </div>

                <div className="mt-5 pt-3 border-t border-border-subtle">
                  <Link
                    href={href}
                    className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-ceremonial text-lavender group-hover:text-lavender-light transition-colors"
                  >
                    <span>Read Now</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* 6. REFLECTIVE QUESTIONS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8" aria-labelledby="tarot-heading">
        <div className="text-center max-w-3xl mx-auto space-y-4 mb-10">
          <MoonPhaseRibbon className="my-2" />
          <h2
            id="tarot-heading"
            className="text-2xl sm:text-4xl font-display font-semibold text-bone tracking-wide leading-snug"
          >
            Sometimes you don’t need an answer. You need a better question.
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {reflectiveQuestions.map(({ slug, spread, fallbackTitle, image, alt }) => (
            <TrackedLink
              key={slug}
              href={`/tarot/${slug}`}
              eventName="tarot_cta_click"
              eventProps={{
                cta_location: "reflective_questions",
                tarotSlug: slug,
                destination: `/tarot/${slug}`,
              }}
              className="tarot-frame group overflow-hidden flex flex-col justify-between p-5 text-center"
            >
              <div className="relative w-full aspect-[16/10] overflow-hidden mb-3 mix-blend-lighten">
                <Image
                  src={image}
                  alt={alt}
                  fill
                  sizes="(max-width: 768px) 90vw, 380px"
                  className="object-cover object-center group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-surface to-transparent pointer-events-none" />
              </div>
              <div className="space-y-2">
                <h3 className="font-display text-lg sm:text-xl font-semibold text-bone group-hover:text-lavender-light transition-colors">
                  {spread?.title || fallbackTitle}
                </h3>
                <span className="inline-flex items-center justify-center text-xs font-mono text-lavender group-hover:text-lavender-light pt-1">
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </span>
              </div>
            </TrackedLink>
          ))}
        </div>
      </section>

      {/* 7. NEWSLETTER */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <CelestialDivider className="max-w-md mx-auto" />
        <EmailSignup />
      </div>
    </div>
  );
}

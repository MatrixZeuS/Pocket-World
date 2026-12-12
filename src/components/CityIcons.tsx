import React, { useEffect, useState } from 'react';
import { FacilityType } from '../game/facilities';
import { ZoneType } from '../game/zones';

export function getFacilityThumbId(type: FacilityType): string {
  switch (type) {
    case 'coal_plant':
      return 'thumb-coal-plant';
    case 'wind_turbine':
      return 'thumb-wind-turbine';
    case 'solar_farm':
      return 'thumb-solar-farm';
    case 'water_pump':
      return 'thumb-water-pump';
    case 'water_tower':
      return 'thumb-water-tower';
    case 'fire_station':
      return 'thumb-fire-station';
    case 'police_station':
      return 'thumb-police';
    case 'clinic':
      return 'thumb-clinic';
    case 'school':
      return 'thumb-school';
    case 'garbage_depot':
      return 'thumb-garbage';
    case 'small_park':
      return 'thumb-small-park';
    case 'large_park':
      return 'thumb-large-park';
    case 'city_hall':
      return 'thumb-city-hall';
    case 'university':
      return 'thumb-university';
    case 'stadium':
      return 'thumb-stadium';
  }
}

export function getFacilityIconName(type: FacilityType): string {
  switch (type) {
    case 'coal_plant':
      return 'coal-plant';
    case 'wind_turbine':
      return 'wind-turbine';
    case 'solar_farm':
      return 'solar-farm';
    case 'water_pump':
      return 'water-pump';
    case 'water_tower':
      return 'water-tower';
    case 'fire_station':
      return 'fire-station';
    case 'police_station':
      return 'police';
    case 'clinic':
      return 'clinic';
    case 'school':
      return 'school';
    case 'garbage_depot':
      return 'garbage';
    case 'small_park':
    case 'city_hall':
    case 'university':
    case 'stadium':
      return 'small-park';
    case 'large_park':
      return 'large-park';
  }
}

export function getZoneThumbId(zone: ZoneType): string | null {
  switch (zone) {
    case 'res_low':
      return 'thumb-house-low';
    case 'res_high':
      return 'thumb-apartment-high';
    case 'com_low':
      return 'thumb-shop-low';
    case 'com_high':
      return 'thumb-office-tower';
    case 'ind':
      return 'thumb-factory';
    default:
      return null;
  }
}

export function AssetIcon({
  name,
  assetIcons,
  alt = '',
  className = 'w-4 h-4 shrink-0',
  fallback,
}: {
  name: string;
  assetIcons?: Record<string, string>;
  alt?: string;
  className?: string;
  fallback: React.ReactNode;
}) {
  const src = assetIcons?.[name];
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={src}
      alt={alt}
      aria-hidden={alt === '' ? true : undefined}
      onError={() => setFailed(true)}
      className={`${className} object-contain select-none`}
      draggable={false}
    />
  );
}

export function AssetThumb({
  id,
  assetFiles,
  alt,
  className = 'w-8 h-8 rounded-lg',
  swatch,
}: {
  id: string | null | undefined;
  assetFiles?: Record<string, string>;
  alt: string;
  className?: string;
  swatch?: string;
}) {
  const src = id ? assetFiles?.[id] : undefined;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    if (swatch) {
      return (
        <span
          className="w-3.5 h-3.5 rounded-sm border border-white/25 shrink-0"
          style={{ backgroundColor: swatch }}
          aria-hidden="true"
        />
      );
    }
    return null;
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className={`${className} bg-white/10 border border-white/15 p-0.5 object-contain shrink-0 select-none`}
      draggable={false}
    />
  );
}

export function RoadCategoryIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 20L9 4M19 20L15 4" />
      <path d="M12 6v3M12 12v3M12 18v2" strokeDasharray="2 2" />
    </svg>
  );
}

export function ZoneCategoryIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="1.5" fill="currentColor" fillOpacity="0.18" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
      <rect x="13" y="13" width="8" height="8" rx="1.5" fill="currentColor" fillOpacity="0.18" />
    </svg>
  );
}

export function UtilitiesIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
    </svg>
  );
}

export function ServicesIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 21h18M5 21V9l7-5 7 5v12" />
      <path d="M9 21v-6h6v6" />
      <path d="M12 8v4M10 10h4" />
    </svg>
  );
}

export function ParksIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3l-5 7h3l-3 5h10l-3-5h3l-5-7z" />
      <path d="M12 15v6M8 21h8" />
    </svg>
  );
}

export function BulldozeIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 16h11v-5H6l-3 5z" />
      <path d="M14 14h4l2 4" />
      <path d="M20 12v7" />
      <circle cx="6.5" cy="18.5" r="2" />
      <circle cx="12.5" cy="18.5" r="2" />
    </svg>
  );
}

export function InfoIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </svg>
  );
}

export function DiceIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="8.5" cy="8.5" r="1" fill="currentColor" />
      <circle cx="15.5" cy="8.5" r="1" fill="currentColor" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
      <circle cx="8.5" cy="15.5" r="1" fill="currentColor" />
      <circle cx="15.5" cy="15.5" r="1" fill="currentColor" />
    </svg>
  );
}

export function HappinessFaceIcon({
  score,
  className = 'w-4 h-4',
  assetIcons,
}: {
  score: number;
  className?: string;
  assetIcons?: Record<string, string>;
}) {
  const iconName =
    score >= 82
      ? 'happiness-very-happy'
      : score >= 65
        ? 'happiness-happy'
        : score >= 45
          ? 'happiness-neutral'
          : score >= 28
            ? 'happiness-sad'
            : 'happiness-very-sad';

  const color =
    score >= 68 ? 'text-emerald-400' : score >= 45 ? 'text-amber-300' : 'text-rose-400';

  const svgFallback = (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${className} ${color}`}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="9" cy="10" r="0.8" fill="currentColor" />
      <circle cx="15" cy="10" r="0.8" fill="currentColor" />
      {score >= 68 ? (
        <path d="M8.5 14.5c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2" />
      ) : score >= 45 ? (
        <path d="M8.5 15h7" />
      ) : (
        <path d="M8.5 16.2c1-1.3 2.2-1.8 3.5-1.8s2.5.5 3.5 1.8" />
      )}
    </svg>
  );

  return (
    <AssetIcon
      name={iconName}
      assetIcons={assetIcons}
      className={className}
      fallback={svgFallback}
    />
  );
}

export function OverlayIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3L3 8l9 5 9-5-9-5z" />
      <path d="M3 13l9 5 9-5" />
      <path d="M3 18l9 5 9-5" />
    </svg>
  );
}

export function SettingsIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

export function PowerBoltIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12L13 2z" />
    </svg>
  );
}

export function WaterDropIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2.5C8.5 7.2 6 10.6 6 14.2a6 6 0 0 0 12 0c0-3.6-2.5-7-6-11.7z" />
    </svg>
  );
}

export function TrendArrowIcon({
  trend,
  className = 'w-3.5 h-3.5',
}: {
  trend: -1 | 0 | 1;
  className?: string;
}) {
  if (trend === 1) {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={`${className} text-emerald-400`} aria-label="Population growing">
        <path d="M3 11L7.5 6.5L10 9L13.5 5" />
        <path d="M10.5 5H13.5V8" />
      </svg>
    );
  }
  if (trend === -1) {
    return (
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={`${className} text-rose-400`} aria-label="Population declining">
        <path d="M3 5L7.5 9.5L10 7L13.5 11" />
        <path d="M10.5 11H13.5V8" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" className={`${className} text-slate-400`} aria-label="Population steady">
      <path d="M3 8h10" />
    </svg>
  );
}

export function ZonePatternBadge({ zoneType }: { zoneType: ZoneType }) {
  const cls =
    zoneType === 'res_low' || zoneType === 'res_high'
      ? 'cb-res'
      : zoneType === 'com_low' || zoneType === 'com_high'
        ? 'cb-com'
        : 'cb-ind';
  const letter =
    zoneType === 'res_low' || zoneType === 'res_high'
      ? 'R'
      : zoneType === 'com_low' || zoneType === 'com_high'
        ? 'C'
        : 'I';
  return (
    <span
      aria-hidden="true"
      className={`w-4 h-4 rounded-[4px] border border-white/30 inline-flex items-center justify-center text-[9px] font-black text-slate-950 shrink-0 ${cls}`}
    >
      {letter}
    </span>
  );
}

export function CloseIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M5 5l10 10M15 5L5 15" />
    </svg>
  );
}

import React, { useEffect, useState } from 'react';
import { FacilityType } from '../game/facilities';
import { DockCategory } from '../game/input';
import { OverlayMode } from '../game/overlays';
import { RoadToolMode } from '../game/roads';
import { ZoneType } from '../game/zones';

export function getFacilityThumbId(type: FacilityType): string {
  switch (type) {
    case 'coal_plant':
    case 'geothermal_plant':
      return 'thumb-coal-plant';
    case 'wind_turbine':
    case 'offshore_wind':
      return 'thumb-wind-turbine';
    case 'solar_farm':
      return 'thumb-solar-farm';
    case 'water_pump':
    case 'water_treatment':
      return 'thumb-water-pump';
    case 'water_tower':
      return 'thumb-water-tower';
    case 'fire_station':
      return 'thumb-fire-station';
    case 'police_station':
      return 'thumb-police';
    case 'clinic':
    case 'hospital':
    case 'medical_center':
      return 'thumb-clinic';
    case 'school':
    case 'library':
    case 'high_school':
      return 'thumb-school';
    case 'garbage_depot':
    case 'recycling_center':
      return 'thumb-garbage';
    case 'small_park':
    case 'botanical_plaza':
      return 'thumb-small-park';
    case 'large_park':
      return 'thumb-large-park';
    case 'city_hall':
    case 'bus_depot':
    case 'metro_station':
    case 'cargo_harbor':
    case 'cruise_port':
      return 'thumb-city-hall';
    case 'university':
      return 'thumb-university';
    case 'stadium':
    case 'observation_tower':
      return 'thumb-stadium';
  }
}

export function getFacilityIconName(type: FacilityType): string {
  switch (type) {
    case 'coal_plant':
    case 'geothermal_plant':
      return 'coal-plant';
    case 'wind_turbine':
    case 'offshore_wind':
      return 'wind-turbine';
    case 'solar_farm':
      return 'solar-farm';
    case 'water_pump':
    case 'water_treatment':
      return 'water-pump';
    case 'water_tower':
      return 'water-tower';
    case 'fire_station':
      return 'fire-station';
    case 'police_station':
      return 'police';
    case 'clinic':
    case 'hospital':
    case 'medical_center':
      return 'clinic';
    case 'school':
    case 'library':
    case 'high_school':
    case 'university':
      return 'school';
    case 'garbage_depot':
    case 'recycling_center':
      return 'garbage';
    case 'small_park':
    case 'botanical_plaza':
    case 'city_hall':
    case 'bus_depot':
    case 'metro_station':
    case 'cargo_harbor':
    case 'cruise_port':
    case 'stadium':
    case 'observation_tower':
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
    case 'ind_high':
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
  className = 'w-8 h-8 rounded-sm',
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
          className="w-3.5 h-3.5 rounded-[4px] border border-white/25 shrink-0"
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
      className={`${className} bg-panel-base/80 border border-white/10 p-0.5 object-contain shrink-0 select-none`}
      draggable={false}
    />
  );
}

export function SelectCursorIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 3l14 7-6 2-2 6L5 3z" />
    </svg>
  );
}

export function SeaLanesIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 15l8-3 8 3-2 4H6l-2-4z" />
      <path d="M8 12V7h8v5" />
      <path d="M3 20c3-1.5 6-1.5 9 0s6 1.5 9 0" className="text-cat-sea" stroke="currentColor" />
    </svg>
  );
}

export function MinimizeHudIcon({ minimized, className = 'w-4 h-4' }: { minimized: boolean; className?: string }) {
  return minimized ? (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  ) : (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </svg>
  );
}

export function DockCategorySvg({
  category,
  className = 'w-6 h-6',
}: {
  category: DockCategory;
  className?: string;
}) {
  switch (category) {
    case 'select':
      return <SelectCursorIcon className={className} />;
    case 'zones':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="5" height="16" rx="1" className="text-zone-r" stroke="currentColor" />
          <rect x="10" y="8" width="5" height="12" rx="1" className="text-zone-c" stroke="currentColor" />
          <rect x="17" y="11" width="4" height="9" rx="1" className="text-zone-i" stroke="currentColor" />
        </svg>
      );
    case 'roads':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 20L9 4M19 20L15 4" />
          <path d="M12 6v3M12 12v3M12 18v2" className="text-cat-roads" stroke="currentColor" />
        </svg>
      );
    case 'sea_lanes':
      return <SeaLanesIcon className={className} />;
    case 'electricity':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
          <circle cx="18" cy="5" r="2" className="text-cat-electricity" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'water':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3C12 3 6 10 6 14.5a6 6 0 0 0 12 0C18 10 12 3 12 3z" />
          <path d="M9.5 15.5a2.5 2.5 0 0 0 2.5 2.5" className="text-cat-water" stroke="currentColor" />
        </svg>
      );
    case 'garbage':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7h16" />
          <path d="M9 7V4h6v3" className="text-cat-garbage" stroke="currentColor" />
          <path d="M6 7l1 13h10l1-13" />
        </svg>
      );
    case 'healthcare':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M12 8v8M8 12h8" className="text-cat-healthcare" stroke="currentColor" />
        </svg>
      );
    case 'fire':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3c2 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1-4.5 2.5-6.5" />
          <path d="M12 13a2.5 2.5 0 0 1 2.5 2.5c0 1.5-1 2.5-2.5 2.5s-2.5-1-2.5-2.5" className="text-cat-fire" stroke="currentColor" />
        </svg>
      );
    case 'police':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
          <circle cx="12" cy="11" r="2" className="text-cat-police" stroke="currentColor" />
        </svg>
      );
    case 'education':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 10l9-5 9 5-9 5-9-5z" />
          <path d="M7 12.5v4.5c0 1.5 2.2 2.5 5 2.5s5-1 5-2.5v-4.5" className="text-cat-education" stroke="currentColor" />
        </svg>
      );
    case 'transit':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="5" y="4" width="14" height="13" rx="3" />
          <path d="M5 11h14" className="text-cat-transit" stroke="currentColor" />
          <circle cx="8.5" cy="14.5" r="1" fill="currentColor" />
          <circle cx="15.5" cy="14.5" r="1" fill="currentColor" />
          <path d="M7 17l-2 3M17 17l2 3" />
        </svg>
      );
    case 'parks':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 4l-5 8h10l-5-8z" className="text-cat-parks" stroke="currentColor" />
          <path d="M12 12v8M9 20h6" />
        </svg>
      );
    case 'landmarks':
      return (
        <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3l2.5 5.5L20 9.5l-4 4 1 5.5-5-2.8-5 2.8 1-5.5-4-4 5.5-1L12 3z" className="text-cat-landmarks" stroke="currentColor" />
        </svg>
      );
    case 'bulldoze':
      return <BulldozeIcon className={className} />;
    default:
      return <InfoIcon className={className} />;
  }
}

export function OverlayMenuIcon({ mode, className = 'w-4 h-4 shrink-0' }: { mode: OverlayMode; className?: string }) {
  switch (mode) {
    case 'power':
      return (
        <svg className={`${className} text-cat-electricity`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
        </svg>
      );
    case 'water':
      return (
        <svg className={`${className} text-cat-water`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 3C12 3 6 10 6 14.5a6 6 0 0 0 12 0C18 10 12 3 12 3z" />
        </svg>
      );
    case 'pollution':
      return (
        <svg className={`${className} text-warning`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 17h16M6 13c0-3 2.5-5 6-5s6 2 6 5" />
        </svg>
      );
    case 'noise':
      return (
        <svg className={`${className} text-cat-fire`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M11 5L6 9H3v6h3l5 4V5z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
        </svg>
      );
    case 'traffic':
      return (
        <svg className={`${className} text-cat-roads`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M5 20L9 4M19 20L15 4" />
        </svg>
      );
    case 'transit':
      return (
        <svg className={`${className} text-cat-transit`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="5" y="4" width="14" height="13" rx="3" />
          <path d="M5 11h14" />
        </svg>
      );
    case 'land_value':
      return (
        <svg className={`${className} text-cat-landmarks`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 3v18M16 7H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H8" />
        </svg>
      );
    case 'happiness':
      return (
        <svg className={`${className} text-positive`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 14.5a4 4 0 0 0 7 0" />
        </svg>
      );
    case 'clinic':
      return (
        <svg className={`${className} text-cat-healthcare`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 7v10M7 12h10" />
        </svg>
      );
    case 'school':
      return (
        <svg className={`${className} text-cat-education`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M3 10l9-5 9 5-9 5-9-5z" />
        </svg>
      );
    case 'fire':
      return (
        <svg className={`${className} text-cat-fire`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 3c2 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1-4.5 2.5-6.5" />
        </svg>
      );
    case 'police':
      return (
        <svg className={`${className} text-cat-police`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
        </svg>
      );
    case 'garbage':
      return (
        <svg className={`${className} text-cat-garbage`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
        </svg>
      );
    case 'parks':
      return (
        <svg className={`${className} text-cat-parks`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M12 4l-5 8h10l-5-8zM12 12v8" />
        </svg>
      );
    default:
      return <OverlayIcon className={className} />;
  }
}

export function RoadCrossSectionSvg({ mode }: { mode: RoadToolMode }) {
  if (mode === 'street') {
    return (
      <svg className="w-full h-10 rounded-[4px] bg-panel-base/80" viewBox="0 0 180 40" fill="none" aria-hidden="true">
        <rect x="10" y="26" width="22" height="6" fill="#64748B" />
        <rect x="32" y="28" width="116" height="4" fill="#334155" />
        <line x1="90" y1="28" x2="90" y2="32" stroke="#F2C94C" strokeWidth="1.5" strokeDasharray="2 2" />
        <rect x="148" y="26" width="22" height="6" fill="#64748B" />
        <path d="M21 20v6M159 20v6" stroke="#90A0B4" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (mode === 'avenue') {
    return (
      <svg className="w-full h-10 rounded-[4px] bg-panel-base/80" viewBox="0 0 180 40" fill="none" aria-hidden="true">
        <rect x="6" y="25" width="18" height="7" fill="#64748B" />
        <rect x="24" y="28" width="58" height="4" fill="#334155" />
        <rect x="82" y="23" width="16" height="9" rx="1" fill="#5CCB7B" fillOpacity="0.7" />
        <rect x="98" y="28" width="58" height="4" fill="#334155" />
        <rect x="156" y="25" width="18" height="7" fill="#64748B" />
        <circle cx="90" cy="18" r="4" fill="#6DD16F" fillOpacity="0.7" />
      </svg>
    );
  }
  if (mode === 'bridge') {
    return (
      <svg className="w-full h-10 rounded-[4px] bg-panel-base/80" viewBox="0 0 180 40" fill="none" aria-hidden="true">
        <rect x="12" y="24" width="156" height="5" fill="#64748B" />
        <path d="M40 24V10M140 24V10" stroke="#9AA5B4" strokeWidth="2" />
        <path d="M40 10L12 24M40 10L68 24M140 10L112 24M140 10L168 24" stroke="#9AA5B4" strokeWidth="1" />
        <path d="M10 35 Q 50 32, 90 35 T 170 35" stroke="#4F9DFF" strokeWidth="2" strokeOpacity="0.6" />
      </svg>
    );
  }
  if (mode === 'flyover') {
    return (
      <svg className="w-full h-10 rounded-[4px] bg-panel-base/80" viewBox="0 0 180 40" fill="none" aria-hidden="true">
        <rect x="12" y="13" width="156" height="5" rx="1" fill="#64748B" />
        <rect x="16" y="14" width="148" height="2.5" fill="#334155" />
        <line x1="28" y1="15" x2="152" y2="15" stroke="#F2C94C" strokeWidth="1" strokeDasharray="3 2" />
        <rect x="54" y="18" width="6" height="16" fill="#9AA5B4" />
        <rect x="120" y="18" width="6" height="16" fill="#9AA5B4" />
        <rect x="44" y="32" width="92" height="4" fill="#273241" />
      </svg>
    );
  }
  return (
    <svg className="w-full h-10 rounded-[4px] bg-panel-base/80" viewBox="0 0 180 40" fill="none" aria-hidden="true">
      <rect x="8" y="26" width="164" height="6" fill="#273241" />
      <rect x="12" y="27" width="74" height="4" fill="#334155" />
      <rect x="86" y="24" width="8" height="8" rx="1" fill="#9AA5B4" />
      <rect x="94" y="27" width="74" height="4" fill="#334155" />
      <line x1="49" y1="27" x2="49" y2="31" stroke="#FFFFFF" strokeWidth="1.2" strokeDasharray="3 2" />
      <line x1="131" y1="27" x2="131" y2="31" stroke="#FFFFFF" strokeWidth="1.2" strokeDasharray="3 2" />
    </svg>
  );
}

export function FacilityIsoSvg({
  type,
  accentColor,
}: {
  type: FacilityType;
  accentColor: string;
}) {
  const isHealthcare = type === 'clinic' || type === 'hospital' || type === 'medical_center';
  const isLarge =
    type === 'hospital' ||
    type === 'medical_center' ||
    type === 'large_park' ||
    type === 'botanical_plaza' ||
    type === 'city_hall' ||
    type === 'university' ||
    type === 'stadium' ||
    type === 'cargo_harbor' ||
    type === 'cruise_port';
  return (
    <svg className="w-11 h-11 flex-shrink-0" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <polygon
        points={isLarge ? '24,5 43,14 24,23 5,14' : '24,10 40,18 24,26 8,18'}
        fill="#E2E8F0"
      />
      <polygon
        points={isLarge ? '5,14 24,23 24,42 5,33' : '8,18 24,26 24,38 8,30'}
        fill="#94A3B8"
      />
      <polygon
        points={isLarge ? '43,14 24,23 24,42 43,33' : '40,18 24,26 24,38 40,30'}
        fill="#64748B"
      />
      {isHealthcare ? (
        <path d="M24 10v8M20 14h8" stroke={accentColor} strokeWidth="2.5" strokeLinecap="round" />
      ) : (
        <circle cx="24" cy="14" r="3.5" fill={accentColor} />
      )}
    </svg>
  );
}

export function BulldozeIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 16h12l3-6H8l-5 6z" />
      <circle cx="7" cy="19" r="2" />
      <circle cx="14" cy="19" r="2" />
      <path d="M18 17h3v-4" />
    </svg>
  );
}

export function InfoIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3l8 4.5-8 4.5-8-4.5L12 3z" />
      <path d="M4 12l8 4.5 8-4.5" />
      <path d="M4 16.5L12 21l8-4.5" />
    </svg>
  );
}

export function EconomyIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 19h16" />
      <path d="M6 15v-4M12 15V7M18 15v-6" />
    </svg>
  );
}

export function UndoIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

export function RedoIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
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
    score >= 68 ? 'text-positive' : score >= 45 ? 'text-warning' : 'text-negative';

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
  return <InfoIcon className={className} />;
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
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
    </svg>
  );
}

export function WaterDropIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 2.5C12 2.5 6 9.5 6 14a6 6 0 0 0 12 0c0-4.5-6-11.5-6-11.5z" />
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
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={`${className} text-positive`} aria-label="Population growing">
        <path d="M12 19V5" />
        <path d="M6 11l6-6 6 6" />
      </svg>
    );
  }
  if (trend === -1) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={`${className} text-negative`} aria-label="Population declining">
        <path d="M12 5v14" />
        <path d="M6 13l6 6 6-6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" className={`${className} text-text-muted`} aria-label="Population steady">
      <path d="M3 8h10" />
    </svg>
  );
}

export function ZonePatternBadge({ zoneType }: { zoneType: ZoneType }) {
  const isRes = zoneType === 'res_low' || zoneType === 'res_high';
  const isCom = zoneType === 'com_low' || zoneType === 'com_high';
  const cls = isRes ? 'bg-zone-r text-on-zone-r' : isCom ? 'bg-zone-c text-on-zone-c' : 'bg-zone-i text-on-zone-i';
  const letter = isRes ? 'R' : isCom ? 'C' : 'I';
  return (
    <span
      aria-hidden="true"
      className={`w-6 h-6 rounded-[4px] inline-flex items-center justify-center text-[12px] font-semibold shrink-0 ${cls}`}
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

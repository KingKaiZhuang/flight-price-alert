"use client";

import { useSyncExternalStore } from "react";
import { carrierName, type Fare, type SearchInput } from "../lib/query";

const selectionChange = "flightscrap-carrier-selection";
const temporarySelections = new Map<string, string>();

function subscribe(onChange: () => void) {
  window.addEventListener(selectionChange, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(selectionChange, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readSelection(key: string): string {
  if (!key) return "";
  const temporary = temporarySelections.get(key);
  if (temporary !== undefined) return temporary;
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function useCarrierFilter(query: SearchInput | undefined) {
  // 保留舊版單程的儲存鍵，讓使用者沿用同一航線和出發日的篩選。
  const key = query
    ? ["flightscrap.carriers", query.origin, query.destination, query.departure, ""].join(":")
    : "";
  const raw = useSyncExternalStore(subscribe, () => readSelection(key), () => "");
  let selected: string[] = [];
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) selected = parsed.filter((entry): entry is string => typeof entry === "string");
    } catch {
      // 本機偏好損壞時，先顯示全部報價。
    }
  }

  function changeSelection(next: string[]) {
    if (!key) return;
    const value = next.length ? JSON.stringify(next) : "";
    try {
      if (value) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
      temporarySelections.delete(key);
    } catch {
      temporarySelections.set(key, value);
    }
    window.dispatchEvent(new Event(selectionChange));
  }
  return [selected, changeSelection] as const;
}

export function matchingCarriers(fares: Fare[], selected: string[]): Fare[] {
  if (!selected.length) return fares;
  const included = new Set(selected);
  return fares.filter((fare) => included.has(carrierName(fare)));
}

export function CarrierFilter({ fares, selected, onChange }: {
  fares: Fare[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  const options = [...new Set(fares.map(carrierName).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "zh-TW"));
  if (!options.length && !selected.length) return null;

  return (
    <fieldset className="carrier-filter">
      <legend>篩選航空公司</legend>
      <div className="carrier-options">
        <button type="button" aria-pressed={!selected.length} onClick={() => onChange([])}>全部航空</button>
        {options.map((carrier) => (
          <button
            key={carrier}
            type="button"
            aria-pressed={selected.includes(carrier)}
            onClick={() => onChange(selected.includes(carrier) ? selected.filter((item) => item !== carrier) : [...selected, carrier])}
          >{carrier}</button>
        ))}
      </div>
    </fieldset>
  );
}

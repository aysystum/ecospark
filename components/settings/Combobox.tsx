"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * A select with search, for long lists (every IANA timezone, every country).
 * The trigger is a button; the popover holds a WAI-ARIA combobox input that
 * filters a listbox, with arrow keys, Page Up/Down, Enter and Escape.
 */

export interface ComboOption {
  value: string;
  label: string;
  /** Muted text after the label, e.g. the region of a timezone. */
  detail?: string;
  /** Right-aligned, tabular, e.g. "GMT+5:30". */
  aside?: string;
  /** Extra search terms that aren't displayed. */
  keywords?: string;
}

const MAX_RENDERED = 120;

/** Lowercase and strip combining accents, so "sao paulo" finds São Paulo. */
function fold(s: string): string {
  let out = "";
  for (const ch of s.normalize("NFD")) {
    const c = ch.charCodeAt(0);
    if (c < 0x300 || c > 0x36f) out += ch;
  }
  return out.toLowerCase();
}

export function Combobox({
  id,
  label,
  value,
  options,
  onChange,
  placeholder = "Choose",
  searchPlaceholder = "Search",
  emptyText = "No matches. Try a shorter search.",
  hint,
  error,
  footer,
}: {
  id: string;
  label: string;
  value: string;
  options: ComboOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  hint?: ReactNode;
  error?: string;
  footer?: ReactNode;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;

  const index = useMemo(() => options.map((o) => fold(`${o.label} ${o.detail ?? ""} ${o.aside ?? ""} ${o.keywords ?? ""} ${o.value}`)), [options]);

  const matches = useMemo(() => {
    const tokens = fold(query).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return options;
    const hits: { o: ComboOption; rank: number }[] = [];
    options.forEach((o, i) => {
      if (!tokens.every((t) => index[i].includes(t))) return;
      const l = fold(o.label);
      hits.push({ o, rank: l.startsWith(tokens[0]) ? 0 : l.includes(tokens[0]) ? 1 : 2 });
    });
    return hits.sort((a, b) => a.rank - b.rank).map((h) => h.o);
  }, [query, options, index]);

  const shown = matches.slice(0, MAX_RENDERED);

  function openList() {
    setQuery("");
    const i = options.findIndex((o) => o.value === value);
    setActive(Math.max(0, Math.min(i, MAX_RENDERED - 1)));
    setOpen(true);
  }

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(o: ComboOption) {
    onChange(o.value);
    close(true);
  }

  // Close on a pointer press outside the control.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Keep the active option in view.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const last = shown.length - 1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (a >= last ? 0 : a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (a <= 0 ? last : a - 1));
    } else if (e.key === "PageDown") {
      e.preventDefault();
      setActive((a) => Math.min(last, a + 10));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 10));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const o = shown[active];
      if (o) choose(o);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  const msgId = `${id}-msg`;

  return (
    <div ref={rootRef} className="space-y-1.5">
      <span id={`${id}-label`} className="block text-[0.8125rem] font-medium text-text-2">
        {label}
      </span>
      <div className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}`}
        // aria-invalid doesn't apply to role=button; the error text is
        // announced through aria-describedby instead.
        aria-describedby={msgId}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openList();
          }
        }}
        className={cn(
          "flex h-12 w-full items-center gap-2 rounded-[var(--radius-md)] border bg-ink-1/70 px-3.5 text-left transition-[border-color,box-shadow] duration-300",
          error ? "border-danger/60" : open ? "border-accent/60 shadow-[0_0_0_4px_color-mix(in_oklab,var(--accent)_14%,transparent)]" : "border-line hover:border-line-strong",
        )}
      >
        <span className="min-w-0 flex-1 truncate text-[0.95rem]">
          {selected ? (
            <>
              <span className="text-text-1">{selected.label}</span>
              {selected.detail && <span className="ml-2 text-text-3">{selected.detail}</span>}
            </>
          ) : (
            <span className="text-text-3">{placeholder}</span>
          )}
        </span>
        {selected?.aside && <span className="shrink-0 text-xs text-text-3 tabular">{selected.aside}</span>}
        <ChevronsUpDown className="size-4 shrink-0 text-text-3" aria-hidden />
      </button>

      {open && (
        <div className="glass absolute inset-x-0 top-full z-40 mt-1.5 overflow-hidden rounded-[var(--radius-lg)] shadow-[var(--shadow-float)]">
          <div className="flex items-center gap-2 border-b border-line px-3.5">
            <Search className="size-4 shrink-0 text-text-3" aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={shown[active] ? `${uid}-o-${active}` : undefined}
              aria-label={`Search ${label.toLowerCase()}`}
              value={query}
              placeholder={searchPlaceholder}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="h-11 min-w-0 flex-1 bg-transparent text-sm text-text-1 outline-none placeholder:text-text-3/70"
            />
          </div>
          <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="max-h-72 overflow-y-auto overscroll-contain p-1.5">
            {shown.map((o, i) => {
              const isSel = o.value === value;
              return (
                <li
                  key={o.value || "__none"}
                  id={`${uid}-o-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={isSel}
                  onPointerMove={() => setActive(i)}
                  onClick={() => choose(o)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-sm transition-colors",
                    i === active ? "bg-white/[0.07] text-text-1" : "text-text-2",
                  )}
                >
                  <Check className={cn("size-3.5 shrink-0 text-accent", isSel ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {o.label}
                    {o.detail && <span className="ml-2 text-text-3">{o.detail}</span>}
                  </span>
                  {o.aside && <span className="shrink-0 text-xs text-text-3 tabular">{o.aside}</span>}
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-text-3">{emptyText}</li>}
          </ul>
          {(matches.length > MAX_RENDERED || footer) && (
            <div className="border-t border-line px-3.5 py-2 text-xs text-text-3">
              {matches.length > MAX_RENDERED ? `Showing ${MAX_RENDERED} of ${matches.length}. Keep typing to narrow the list.` : footer}
            </div>
          )}
        </div>
      )}
      </div>

      <div id={msgId} aria-live="polite" className={cn("min-h-[1.125rem] text-xs leading-snug", error ? "text-danger" : "text-text-3")}>
        {error ?? hint}
      </div>
    </div>
  );
}

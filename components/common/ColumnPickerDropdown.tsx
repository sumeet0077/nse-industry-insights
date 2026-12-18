"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Columns } from "lucide-react";

export interface ColumnPickerOption {
    key: string;
    label: string;
    group?: string;
}

interface ColumnPickerDropdownProps {
    buttonLabel: string;
    ariaLabel?: string;
    accentColor?: "blue" | "purple";
    options: ColumnPickerOption[];
    visibility: Record<string, boolean>;
    onToggle: (key: string) => void;
    onSelectAll: () => void;
    onSelectNone: () => void;
    onResetDefaults?: () => void;
}

export function ColumnPickerDropdown({
    buttonLabel,
    ariaLabel,
    accentColor = "blue",
    options,
    visibility,
    onToggle,
    onSelectAll,
    onSelectNone,
    onResetDefaults,
}: ColumnPickerDropdownProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [align, setAlign] = useState<"left" | "right">("right");
    const [openUpward, setOpenUpward] = useState(false);
    const panelId = useId();
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);

    const updatePosition = () => {
        const btn = buttonRef.current;
        if (!btn) return;
        const rect = btn.getBoundingClientRect();
        const panelWidth = Math.min(256, window.innerWidth - 32);
        const mainEl = btn.closest("main");
        const mainRect = mainEl?.getBoundingClientRect();
        const safeLeft = mainRect ? Math.max(8, mainRect.left) : 8;
        const safeRight = mainRect ? Math.min(window.innerWidth - 8, mainRect.right) : window.innerWidth - 8;

        const rightAlignLeftEdge = rect.right - panelWidth;
        const leftAlignRightEdge = rect.left + panelWidth;

        if (rightAlignLeftEdge < safeLeft && leftAlignRightEdge <= safeRight) {
            setAlign("left");
        } else if (rightAlignLeftEdge < safeLeft && safeRight - rect.left > rect.right - safeLeft) {
            setAlign("left");
        } else {
            setAlign("right");
        }

        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        setOpenUpward(spaceBelow < 340 && spaceAbove > spaceBelow);
    };

    useEffect(() => {
        if (!isOpen) return;
        updatePosition();

        function handleClickOutside(event: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        }
        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                setIsOpen(false);
                buttonRef.current?.focus();
            }
        }

        document.addEventListener("mousedown", handleClickOutside);
        document.addEventListener("keydown", handleKeyDown);
        window.addEventListener("resize", updatePosition);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            document.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("resize", updatePosition);
        };
    }, [isOpen]);

    const visibleCount = options.filter((o) => Boolean(visibility[o.key])).length;

    // Group options cleanly while preserving definition order
    const grouped: Array<{ group: string | null; items: ColumnPickerOption[] }> = [];
    for (const opt of options) {
        const g = opt.group ?? null;
        const last = grouped[grouped.length - 1];
        if (!last || last.group !== g) {
            grouped.push({ group: g, items: [opt] });
        } else {
            last.items.push(opt);
        }
    }

    const iconClass = accentColor === "purple" ? "text-purple-400" : "text-blue-400";
    const buttonAccentClass =
        accentColor === "purple"
            ? "border-purple-500/35 bg-purple-500/10 hover:bg-purple-500/20 text-purple-200"
            : "border-slate-700 bg-slate-800/50 hover:bg-slate-700 text-slate-300";

    return (
        <div className="relative" ref={containerRef}>
            <button
                ref={buttonRef}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                aria-label={ariaLabel || buttonLabel}
                onClick={() => {
                    if (!isOpen) updatePosition();
                    setIsOpen((prev) => !prev);
                }}
                className={`flex items-center gap-2 text-xs font-medium border px-3 py-1.5 rounded-md transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${buttonAccentClass}`}
            >
                <Columns size={14} className={iconClass} aria-hidden="true" />
                <span>{buttonLabel}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-black/30 text-slate-300">
                    {visibleCount}/{options.length}
                </span>
                <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className={`transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
                />
            </button>

            {isOpen && (
                <div
                    id={panelId}
                    className={`absolute ${align === "left" ? "left-0" : "right-0"} ${
                        openUpward ? "bottom-full mb-2" : "top-full mt-2"
                    } w-64 max-w-[calc(100vw-2rem)] bg-[#111118] border border-slate-700 rounded-md shadow-2xl overflow-hidden z-50`}
                >
                    <div className="p-2 flex flex-col gap-1 max-h-80 overflow-y-auto">
                        <div className="flex justify-between items-center px-1 mb-1 pb-2 border-b border-slate-700/50 sticky top-0 bg-[#111118] z-10">
                            <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                                {buttonLabel}
                            </span>
                            <div className="flex gap-2 items-center">
                                {onResetDefaults && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={onResetDefaults}
                                            className="text-[10px] text-purple-300 hover:text-purple-200 font-medium"
                                        >
                                            Default
                                        </button>
                                        <span className="text-slate-600 text-[10px]">|</span>
                                    </>
                                )}
                                <button
                                    type="button"
                                    onClick={onSelectAll}
                                    className="text-[10px] text-blue-400 hover:text-blue-300 font-medium"
                                >
                                    All
                                </button>
                                <span className="text-slate-600 text-[10px]">|</span>
                                <button
                                    type="button"
                                    onClick={onSelectNone}
                                    className="text-[10px] text-red-400 hover:text-red-300 font-medium"
                                >
                                    None
                                </button>
                            </div>
                        </div>

                        {grouped.map((sec, idx) => (
                            <div key={sec.group ?? `group-${idx}`} className={idx > 0 ? "mt-1.5 pt-1.5 border-t border-slate-800/80" : ""}>
                                {sec.group && (
                                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                        {sec.group}
                                    </div>
                                )}
                                {sec.items.map((col) => (
                                    <label
                                        key={col.key}
                                        className="flex items-center gap-2 px-2 py-1.5 hover:bg-white/5 rounded cursor-pointer text-xs text-slate-300 transition-colors"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={Boolean(visibility[col.key])}
                                            onChange={() => onToggle(col.key)}
                                            className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500 h-3.5 w-3.5"
                                        />
                                        <span className="truncate">{col.label}</span>
                                    </label>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

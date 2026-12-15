"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type BarDatum = { label: string; value: number };
type Format = "inr-paise" | "count" | "percent";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const compactInr = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

function fmt(v: number, format: Format, compact = false): string {
  if (format === "inr-paise") return compact ? `₹${compactInr.format(v / 100)}` : inr.format(v / 100);
  if (format === "percent") return `${v}%`;
  return v.toLocaleString("en-IN");
}

/**
 * Single-series bar chart (one hue — the brand's chart-1 token, defined for
 * light and dark themes; a single series needs no legend, the title names it).
 * Thin rounded bars on a recessive grid, a hover tooltip, and a visually
 * hidden data table so the values are never available only as graphics.
 */
export function SimpleBarChart({ data, format, title, height = 220 }: { data: BarDatum[]; format: Format; title: string; height?: number }) {
  return (
    <figure className="grid gap-2">
      <div style={{ height }} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} interval={0} />
            <YAxis tickLine={false} axisLine={false} width={56} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} tickFormatter={(v: number) => fmt(v, format, true)} allowDecimals={format !== "count"} />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.5 }}
              contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--popover-foreground)", fontSize: 12 }}
              labelStyle={{ color: "var(--muted-foreground)" }}
              formatter={(v) => [fmt(Number(v), format), title]}
            />
            <Bar dataKey="value" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="sr-only">
        <table>
          <caption>{title}</caption>
          <tbody>
            {data.map((d) => (
              <tr key={d.label}>
                <th scope="row">{d.label}</th>
                <td>{fmt(d.value, format)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}

"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

// Series colours validated (dark mode, surface #0b1426) with the dataviz
// palette validator: lightness band, chroma, CVD and normal-vision separation
// and contrast all pass. Text uses text tokens, never series colours.
const OPENED = "#8387fa";
const RESOLVED = "#2fb873";
const AXIS = "#7787a1";
const GRID = "#22314d";

const tooltipStyle = {
  contentStyle: {
    background: "#0f1b31",
    border: "1px solid #31446b",
    borderRadius: 8,
    color: "#e7ecf4",
    fontSize: 13,
  },
  labelStyle: { color: "#a3afc4", marginBottom: 4 },
  itemStyle: { color: "#e7ecf4", padding: 0 },
};

function shortDay(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  return d.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function IssueTrendChart({
  data,
}: {
  data: Array<{ day: string; opened: number; resolved: number }>;
}) {
  const last = data.length - 1;
  // Direct label at the end of each line (identity never relies on colour alone).
  const endLabel = (name: string, color: string) =>
    function EndLabel(raw: unknown) {
      const props = (raw ?? {}) as { x?: number | string; y?: number | string; index?: number };
      if (props.index !== last || props.x === undefined || props.y === undefined) return <g />;
      return (
        <g>
          <circle
            cx={Number(props.x)}
            cy={Number(props.y)}
            r={4}
            fill={color}
            stroke="#0b1426"
            strokeWidth={2}
          />
          <text
            x={Number(props.x) - 8}
            y={Number(props.y) - 10}
            textAnchor="end"
            fill="#a3afc4"
            fontSize={12}
          >
            {name}
          </text>
        </g>
      );
    };
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 22, right: 16, bottom: 0, left: -12 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="day"
            tickFormatter={shortDay}
            tick={{ fill: AXIS, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={28}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: AXIS, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={40}
          />
          <Tooltip
            {...tooltipStyle}
            labelFormatter={(label: unknown) => shortDay(String(label))}
            cursor={{ stroke: "#31446b", strokeWidth: 1 }}
          />
          <Legend
            verticalAlign="top"
            align="right"
            height={28}
            iconType="plainline"
            wrapperStyle={{ color: "#a3afc4", fontSize: 12 }}
          />
          <Line
            type="monotone"
            dataKey="opened"
            name="New findings"
            stroke={OPENED}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 5 }}
            label={endLabel("New", OPENED)}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="resolved"
            name="Resolved"
            stroke={RESOLVED}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 5 }}
            label={endLabel("Resolved", RESOLVED)}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function HealthChart({
  data,
}: {
  data: Array<{ label: string; issues: number; pages: number }>;
}) {
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          margin={{ top: 8, right: 8, bottom: 0, left: -12 }}
          barCategoryGap="30%"
        >
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fill: AXIS, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: AXIS, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={40}
          />
          <Tooltip
            {...tooltipStyle}
            cursor={{ fill: "rgba(131,135,250,0.08)" }}
            formatter={(
              value: unknown,
              _name: unknown,
              item: { payload?: unknown } | undefined,
            ) => [
              `${String(value)} issues on ${(item?.payload as { pages?: number } | undefined)?.pages ?? 0} pages`,
              "Detected",
            ]}
          />
          <Bar
            dataKey="issues"
            name="Issues detected"
            fill={OPENED}
            radius={[4, 4, 0, 0]}
            maxBarSize={36}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

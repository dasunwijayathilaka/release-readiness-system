interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export function DonutChart({ slices, centerLabel }: { slices: DonutSlice[]; centerLabel?: string }) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label={centerLabel ?? 'Chart'}>
        <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--surface-3)" strokeWidth="16" />
        {total > 0 &&
          slices.map((slice) => {
            const fraction = slice.value / total;
            const dash = fraction * circumference;
            const element = (
              <circle
                key={slice.label}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth="16"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 70 70)"
              />
            );
            offset += dash;
            return element;
          })}
        <text x="70" y="66" textAnchor="middle" className="donut-center">
          {total}
        </text>
        <text x="70" y="84" textAnchor="middle" className="donut-sub">
          {centerLabel ?? 'total'}
        </text>
      </svg>
      <ul className="legend">
        {slices.map((slice) => (
          <li key={slice.label}>
            <span className="swatch" style={{ background: slice.color }} aria-hidden="true" />
            {slice.label}: <strong>{slice.value}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface DayCount {
  day: string;
  pass: number;
  fail: number;
  blocked: number;
}

export function ExecutionsBarChart({ data }: { data: DayCount[] }) {
  if (data.length === 0) {
    return <p className="chart-empty">No executions in the last 14 days.</p>;
  }
  const max = Math.max(1, ...data.map((d) => d.pass + d.fail + d.blocked));
  const width = Math.max(420, data.length * 34);
  const height = 180;
  const pad = 24;

  return (
    <div className="chart-scroll">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label="Executions per day, last 14 days">
        {[0.25, 0.5, 0.75, 1].map((tick) => (
          <g key={tick}>
            <line x1={pad} x2={width - 4} y1={height - pad - tick * (height - pad * 2)} y2={height - pad - tick * (height - pad * 2)} className="grid-line" />
            <text x={2} y={height - pad - tick * (height - pad * 2) + 4} className="axis-text">
              {max <= 4 ? (max * tick).toFixed(1) : Math.round(max * tick)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const barWidth = 18;
          const x = pad + 8 + i * 34;
          const unit = (height - pad * 2) / max;
          const segments = [
            { value: d.pass, color: 'var(--success)', kind: 'pass' },
            { value: d.fail, color: 'var(--danger)', kind: 'fail' },
            { value: d.blocked, color: 'var(--warning)', kind: 'blocked' }
          ];
          let y = height - pad;
          return (
            <g key={d.day}>
              {segments.map((seg) => {
                if (seg.value <= 0) return null;
                const h = seg.value * unit;
                y -= h;
                return (
                  <rect
                    key={seg.kind}
                    x={x}
                    y={y}
                    width={barWidth}
                    height={h}
                    fill={seg.color}
                    rx={2}
                  >
                    <title>{`${d.day}: ${seg.kind} ${seg.value}`}</title>
                  </rect>
                );
              })}
              <text x={x + barWidth / 2} y={height - 8} textAnchor="middle" className="axis-text">
                {d.day.slice(5)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const pct = Math.round(value * 100);
  return (
    <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="progress-fill" style={{ width: `${pct}%` }} />
      <span className="progress-text">{pct}%</span>
    </div>
  );
}

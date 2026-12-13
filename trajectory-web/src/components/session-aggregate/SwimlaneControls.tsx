import {
  lengthMs,
  type Interval,
} from "../../lib/trajectory/analysis/intervals.ts";
import { viewport } from "../../lib/trajectory/analysis/lanes.ts";
import { clock, instant, duration } from "./analysis.ts";
interface Props {
  domain: Interval;
  window: Interval;
  change: (span: Interval) => void;
  selectRange: (span: Interval) => void;
}
function applyRange(
  e: React.FormEvent<HTMLFormElement>,
  { domain, selectRange }: Props,
) {
  e.preventDefault();
  const values = new FormData(e.currentTarget);
  const start = Number(values.get("from")),
    end = Number(values.get("to"));
  const input = e.currentTarget.querySelector<HTMLInputElement>('[name="to"]')!;
  input.setCustomValidity(start >= end ? "结束需晚于开始" : "");
  if (input.reportValidity())
    selectRange({ start: domain.start + start, end: domain.start + end });
}
function ExactRange(props: Props) {
  const { domain, window } = props;
  const length = lengthMs(domain);
  return (
    <details className="lane-exact">
      <summary>指定时间范围</summary>
      <form
        key={window.start + ":" + window.end}
        onSubmit={(e) => applyRange(e, props)}
        onChange={(e) =>
          e.currentTarget
            .querySelector<HTMLInputElement>('[name="to"]')!
            .setCustomValidity("")
        }
      >
        <span>相对 {instant(domain.start)} 的毫秒偏移 · 左闭右开</span>
        <label>
          起点{" "}
          <input
            required
            type="number"
            name="from"
            min={0}
            max={length - 1}
            defaultValue={window.start - domain.start}
          />
        </label>
        <label>
          终点{" "}
          <input
            required
            type="number"
            name="to"
            min={1}
            max={length}
            defaultValue={window.end - domain.start}
          />
        </label>
        <button type="submit">应用选区</button>
      </form>
    </details>
  );
}
function Zoom({ window, domain, change }: Props) {
  const size = lengthMs(window);
  const center = window.start + size / 2;
  const move = (n: number) => change(viewport(domain, center + n * size, size));
  return (
    <>
      <button
        type="button"
        aria-label="向前平移"
        disabled={window.start === domain.start}
        onClick={() => move(-0.5)}
      >
        ←
      </button>
      <button
        type="button"
        aria-label="向后平移"
        disabled={window.end === domain.end}
        onClick={() => move(0.5)}
      >
        →
      </button>
      <button
        type="button"
        aria-label="放大"
        disabled={size <= 1}
        onClick={() => change(viewport(domain, center, size / 2))}
      >
        ＋
      </button>
      <button
        type="button"
        aria-label="缩小"
        disabled={size === lengthMs(domain)}
        onClick={() => change(viewport(domain, center, size * 2))}
      >
        −
      </button>
      <button type="button" onClick={() => change(domain)}>
        全览
      </button>
    </>
  );
}
export function SwimlaneControls(props: Props) {
  const { window, domain, change, selectRange } = props;
  const size = lengthMs(window);
  return (
    <>
      <div className="lane-controls" role="group" aria-label="泳道时间窗口">
        <Zoom {...props} />
        <input
          type="range"
          aria-label="平移时间窗口"
          min={0}
          max={lengthMs(domain) - size}
          value={window.start - domain.start}
          onChange={(e) =>
            change(
              viewport(
                domain,
                domain.start + Number(e.target.value) + size / 2,
                size,
              ),
            )
          }
        />
        <button type="button" onClick={() => selectRange(window)}>
          选取当前窗口
        </button>
        <ExactRange {...props} />
      </div>
      <div className="lane-bounds">
        {instant(window.start)} 至 {instant(window.end)} · 窗宽 {duration(size)}{" "}
        · 缩放和平移不改变统计
      </div>
    </>
  );
}
export function Ruler({ window }: { window: Interval | null }) {
  return (
    <div className="lane-row lane-ruler">
      <strong>代理 / UTC</strong>
      <div>
        {window
          ? [0, 0.5, 1].map((f) => (
              <span key={f}>
                {clock(Math.round(window.start + lengthMs(window) * f))}
              </span>
            ))
          : "没有有效时间，按代理查看未定时活动"}
      </div>
    </div>
  );
}

import { useEffect, useRef, type CSSProperties } from 'react';
import type { Phrase, TracePoint } from '../model';

const PALETTE = {
  backdrop: '#30213b',
  guide: '#ffffff22',
  grid: '#ffffff2d',
  label: '#e3d5e9',
  axis: '#baa9c3',
  guideFill: '#f1c2f012',
  reference: '#e6aee3',
  good: '#75e2ad',
  near: '#ffc775',
  off: '#ff899b',
  uncertain: '#decce4',
};

interface GraphProps {
  reference: Phrase;
  trace: readonly TracePoint[];
  playhead: number | null;
}

const LEGEND = [
  ['Guru reference', '#905886'],
  ['On pitch', '#23956a'],
  ['Slightly off', '#ad7315'],
  ['Needs attention', '#ba455e'],
];

function drawPitchGraph(canvas: HTMLCanvasElement, { reference, trace, playhead }: GraphProps) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const context = canvas.getContext('2d');
  if (!context || width <= 0 || height <= 0) return;

  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = PALETTE.backdrop;
  context.fillRect(0, 0, width, height);

  const left = width < 410 ? 42 : 52;
  const right = width - 16;
  const top = 22;
  const bottom = height - 32;
  const plots = [...new Map(reference.notes.map((note) => [note.cents, note.swara])).entries()];
  const range = [...plots.map(([cents]) => cents), ...reference.curve.map((point) => point.cents), 0];
  const min = Math.min(...range) - 150;
  const max = Math.max(...range) + 150;
  const span = Math.max(reference.duration, 0.01);
  const x = (time: number) => left + (time / span) * (right - left);
  const y = (cents: number) => top + ((max - cents) / (max - min)) * (bottom - top);

  context.font = '600 11px system-ui, sans-serif';
  context.textBaseline = 'middle';
  context.textAlign = 'right';
  context.setLineDash([3, 5]);
  context.strokeStyle = PALETTE.guide;
  context.fillStyle = PALETTE.label;
  for (const [cents, label] of plots) {
    const row = y(cents);
    context.beginPath();
    context.moveTo(left, row);
    context.lineTo(right, row);
    context.stroke();
    context.fillText(label, left - 8, row, left - 10);
  }

  context.strokeStyle = PALETTE.grid;
  context.textAlign = 'center';
  context.fillStyle = PALETTE.axis;
  for (const beat of reference.beats) {
    if (beat < 0 || beat > span) continue;
    context.beginPath();
    context.moveTo(x(beat), top - 2);
    context.lineTo(x(beat), bottom);
    context.stroke();
  }
  const tickWidth = width < 410 ? 68 : 95;
  const ticks = Math.max(2, Math.floor((right - left) / tickWidth));
  for (let i = 0; i <= ticks; i += 1) {
    const time = (span * i) / ticks;
    const label = time.toFixed(1).replace(/\.0$/, '');
    context.fillText(`${label}s`, x(time) - (i === ticks ? 3 : 0), height - 16);
  }

  context.setLineDash([]);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.save();
  context.beginPath();
  context.rect(left - 2, top - 2, right - left + 4, bottom - top + 4);
  context.clip();

  context.fillStyle = PALETTE.guideFill;
  for (const note of reference.notes) {
    const column = x(note.start);
    context.fillRect(column, y(note.cents) - 9, Math.max(0, x(note.end) - column), 18);
  }

  if (reference.curve.length > 0) {
    const sounded: { start: number; end: number }[] = [];
    for (const note of reference.notes) {
      const segment = sounded.at(-1);
      if (segment && note.start - segment.end < 0.0001) segment.end = Math.max(segment.end, note.end);
      else sounded.push({ start: note.start, end: note.end });
    }
    context.strokeStyle = PALETTE.reference;
    context.lineWidth = 2;
    context.beginPath();
    let index = 0;
    let previousSegment = -1;
    for (const point of reference.curve) {
      while (index < sounded.length && point.time > sounded[index].end + 0.0001) index += 1;
      const segment = sounded[index];
      if (!segment || point.time < segment.start - 0.0001) continue;
      if (previousSegment === index) context.lineTo(x(point.time), y(point.cents));
      else context.moveTo(x(point.time), y(point.cents));
      previousSegment = index;
    }
    context.stroke();
  }

  let previous: TracePoint | undefined;
  context.lineWidth = 3;
  for (const point of trace) {
    if (point.cents === null) {
      previous = undefined;
      continue;
    }
    const px = x(point.time);
    const py = y(point.cents);
    context.strokeStyle = PALETTE[point.status];
    context.fillStyle = PALETTE[point.status];
    context.beginPath();
    if (previous && previous.cents !== null && point.time - previous.time <= 0.14) {
      context.moveTo(x(previous.time), y(previous.cents));
      context.lineTo(px, py);
      context.stroke();
    } else {
      context.arc(px, py, 1.6, 0, Math.PI * 2);
      context.fill();
    }
    previous = point;
  }

  if (playhead !== null && playhead >= 0 && playhead <= span) {
    context.strokeStyle = '#ffffffac';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x(playhead), top);
    context.lineTo(x(playhead), bottom);
    context.stroke();
  }
  context.restore();
}

export function PitchGraph(props: GraphProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const animation = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const redraw = () => drawPitchGraph(canvas, latest.current);
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    latest.current = props;
    if (animation.current === null) {
      animation.current = requestAnimationFrame(() => {
        if (canvasRef.current) drawPitchGraph(canvasRef.current, latest.current);
        animation.current = null;
      });
    }
  }, [props]);

  useEffect(() => () => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
  }, []);

  const notes = props.reference.notes.map((note) => note.swara).join(', ');
  return (
    <figure className="pitch-figure">
      <canvas
        className="pitch-canvas"
        ref={canvasRef}
        role="img"
        aria-label={`Pitch graph for ${props.reference.title}. Reference swaras in order: ${notes}.`}
        data-testid="pitch-canvas"
        data-voiced-frames={props.trace.filter((point) => point.cents !== null).length}
      />
      <figcaption className="pitch-legend">
        {LEGEND.map(([label, color]) => (
          <span key={label}>
            <i className="pitch-key" aria-hidden="true" style={{ '--key-color': color } as CSSProperties} />
            {label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

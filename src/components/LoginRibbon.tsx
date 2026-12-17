'use client';

import {useEffect, useRef} from 'react';
import './login-ribbon.css';

// The drawing plane maps edge-to-edge onto the login viewport.
const artworkWidth = 1520;
const artworkHeight = 687.5;
const halfTurnWidth = 700;
const pixelsPerSecond = 47;
const samplesPerFace = 60;
const foldJoinX = 304;
const rimStep = 8;
type Point = [number, number];

// Sample the actual lower silhouette, including where the two edges exchange sides.
function traceLowerRim(edge: Point[], rim: number[]) {
 for (let i = 1; i < edge.length; i++) {
  const [x0, y0] = edge[i - 1];
  const [x1, y1] = edge[i];
  const first = Math.max(0, Math.ceil(x0 / rimStep));
  const last = Math.min(rim.length - 1, Math.floor(x1 / rimStep));
  for (let j = first; j <= last; j++) {
   const t = (j * rimStep - x0) / (x1 - x0);
   rim[j] = Math.max(rim[j], y0 + t * (y1 - y0));
  }
 }
}

function drawLeftFold(ctx: CanvasRenderingContext2D, rim: number[]) {
 const last = rim.length - 1;
 const endY = rim[last];
 const endSlope = (endY - rim[last - 1]) / rimStep;
 const outline = new Path2D();
 outline.moveTo(0, artworkHeight * .79);
 outline.bezierCurveTo(52, 561, 101, 633, 161, 647);
 outline.bezierCurveTo(195, 656, 210, 648, 246, 660);
 outline.bezierCurveTo(267, 667, foldJoinX - 18, endY - 18 * endSlope, foldJoinX, endY);

 const face = new Path2D(outline);
 for (let i = last - 1; i >= 0; i--) face.lineTo(i * rimStep, rim[i]);
 face.closePath();
 const glass = ctx.createLinearGradient(0, 530, foldJoinX, endY);
 glass.addColorStop(0, '#d9d1f2d9');
 glass.addColorStop(.4, '#cbc0efd9');
 glass.addColorStop(.78, '#ad9ddedb');
 glass.addColorStop(1, '#9f90d5ed');
 ctx.save();
 // The rising face crosses in front of this fold before their rims meet.
 ctx.globalCompositeOperation = 'destination-over';
 ctx.strokeStyle = '#9d8ac380';
 ctx.lineWidth = 2;
 ctx.stroke(outline);
 ctx.fillStyle = glass;
 ctx.fill(face);
 ctx.restore();
}

function drawFace(ctx: CanvasRenderingContext2D, start: number, front: boolean, rim: number[]) {
 const direction = front ? 1 : -1;
 const top: Point[] = [];
 const bottom: Point[] = [];

 for (let i = 0; i <= samplesPerFace; i++) {
  const t = i / samplesPerFace;
  const x = start + t * halfTurnWidth;
  const progress = Math.max(0, Math.min(1, x / artworkWidth));
  const bend = Math.PI * progress;
  // Ease upward from the bottom-left corner to half-height on the right.
  const y = artworkHeight * (.75 + .25 * Math.cos(bend));
  const slope = -artworkHeight * Math.PI / (4 * artworkWidth) * Math.sin(bend);
  const halfWidth = 106 * Math.sin(bend / 2) / Math.hypot(1, slope);

  // Rotate the strip around its tangent. Its two edges exchange sides at each fold.
  const across = direction * Math.sin(t * Math.PI) * halfWidth;
  const depth = direction * Math.cos(t * Math.PI) * halfWidth * .24;
  const dx = depth - slope * across;
  const dy = across + slope * depth;
  top.push([x + dx, y + dy]);
  bottom.push([x - dx, y - dy]);
 }
 if (start < foldJoinX + 120 && start + halfTurnWidth > -120) {
  traceLowerRim(top, rim);
  traceLowerRim(bottom, rim);
 }

 const surface = ctx.createLinearGradient(start, 0, start + halfTurnWidth, 0);
 surface.addColorStop(0, front ? '#9f90d5ed' : '#8a79c5e0');
 surface.addColorStop(.16, front ? '#cbc0f1d9' : '#baabe6e6');
 surface.addColorStop(.42, front ? '#dddef8af' : '#d2c4efd9');
 surface.addColorStop(.64, front ? '#f5e5f1b5' : '#d9c9eec7');
 surface.addColorStop(.83, front ? '#d7c8f2d9' : '#bfafe6e6');
 surface.addColorStop(1, front ? '#8a79c5e0' : '#9f90d5ed');
 ctx.beginPath();
 ctx.moveTo(...top[0]);
 for (let i = 1; i < top.length; i++) ctx.lineTo(...top[i]);
 for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(...bottom[i]);
 ctx.closePath();
 ctx.fillStyle = surface;
 ctx.fill();

 // Reflections follow the material edges and travel with the rotating face.
 const reflection = ctx.createLinearGradient(start, 0, start + halfTurnWidth, 0);
 reflection.addColorStop(0, '#ffffff18');
 reflection.addColorStop(.31, '#ffffff7a');
 reflection.addColorStop(.48, '#fffffff5');
 reflection.addColorStop(.67, '#ffffff70');
 reflection.addColorStop(1, '#ffffff18');
 for (const [index, edge] of [top, bottom].entries()) {
  ctx.beginPath();
  ctx.moveTo(...edge[0]);
  for (let i = 1; i < edge.length; i++) ctx.lineTo(...edge[i]);
  ctx.strokeStyle = index === 0 ? '#8063b078' : '#9d8ac372';
  ctx.lineWidth = 2;
  ctx.stroke();
  const opposite = index === 0 ? bottom : top;
  ctx.beginPath();
  for (let i = 0; i < edge.length; i++) {
   const x = edge[i][0] + (opposite[i][0] - edge[i][0]) * .025;
   const y = edge[i][1] + (opposite[i][1] - edge[i][1]) * .025;
   if (i === 0) ctx.moveTo(x, y);
   else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = reflection;
  ctx.lineWidth = index === 0 ? 2.6 : 1.4;
  ctx.stroke();
 }
}

export default function LoginRibbon() {
 const canvasRef = useRef<HTMLCanvasElement>(null);
 useEffect(() => {
  const canvas = canvasRef.current;
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let previousTime = 0;
  let distance = 0;
  const lowerRim = Array<number>(foldJoinX / rimStep + 1);

  const paint = (time: number) => {
   if (previousTime) distance = (distance + (time - previousTime) * pixelsPerSecond / 1000) % (2 * halfTurnWidth);
   previousTime = time;
   ctx.clearRect(0, 0, artworkWidth, artworkHeight);
   lowerRim.fill(-Infinity);
   const fold = 655 + distance;
   const firstFace = Math.floor((-120 - fold) / halfTurnWidth);
   const lastFace = Math.floor((artworkWidth + 120 - fold) / halfTurnWidth);
   for (let face = firstFace; face <= lastFace; face++) {
    drawFace(ctx, fold + face * halfTurnWidth, face % 2 === 0, lowerRim);
   }
   drawLeftFold(ctx, lowerRim);
   if (!reducedMotion.matches) frame = requestAnimationFrame(paint);
  };

  const update = () => {
   cancelAnimationFrame(frame);
   previousTime = 0;
   if (document.hidden) return;
   const {width, height} = canvas.getBoundingClientRect();
   if (!width || !height) return;
   const density = Math.min(window.devicePixelRatio || 1, 1.5);
   canvas.width = Math.round(width * density);
   canvas.height = Math.round(height * density);
   ctx.setTransform(canvas.width / artworkWidth, 0, 0, canvas.height / artworkHeight, 0, 0);
   frame = requestAnimationFrame(paint);
  };
  const resize = new ResizeObserver(update);
  resize.observe(canvas);
  reducedMotion.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  update();
  return () => {
   cancelAnimationFrame(frame);
   resize.disconnect();
   reducedMotion.removeEventListener('change', update);
   document.removeEventListener('visibilitychange', update);
  };
 }, []);

 return <div className="login-backdrop" aria-hidden="true"><canvas ref={canvasRef}/></div>;
}

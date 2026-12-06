import { useCallback, useEffect, useRef, useState } from 'react';

export const playbackSpeeds = [
  { courseSeconds: 60, name: 'Slow' },
  { courseSeconds: 30, name: 'Normal' },
  { courseSeconds: 10, name: 'Fast' },
];
const longestFrameMilliseconds = 100;

export function useCoursePlayback({
  lastIndex,
  selected,
  onSelect,
}: {
  lastIndex: number;
  selected: number;
  onSelect: (index: number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [courseSeconds, setCourseSeconds] = useState(30);
  const selectedIndex = useRef(selected);
  useEffect(() => {
    selectedIndex.current = selected;
  }, [selected]);
  useEffect(() => {
    if (!playing) return;
    let position = selectedIndex.current >= lastIndex ? 0 : selectedIndex.current;
    let previousFrame = performance.now(),
      frame = 0;
    const advance = (now: number) => {
      const seconds = Math.min(now - previousFrame, longestFrameMilliseconds) / 1000;
      previousFrame = now;
      position = Math.min(lastIndex, position + seconds * (lastIndex / courseSeconds));
      onSelect(Math.round(position));
      if (position >= lastIndex) setPlaying(false);
      else frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing, courseSeconds, lastIndex, onSelect]);
  const pause = useCallback(() => setPlaying(false), []);
  const toggle = useCallback(() => setPlaying((current) => !current), []);
  return { playing, courseSeconds, setCourseSeconds, pause, toggle };
}
export type CoursePlayback = ReturnType<typeof useCoursePlayback>;

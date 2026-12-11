import type { CSSProperties } from 'react';

export interface LeaveIndicator {
  key: string;
  name: string;
  label: string;
  style: CSSProperties & {
    '--leave-color': string;
    '--leave-stripe': string;
    '--leave-text': string;
  };
}

export function extractLeaveType(description: string, name: string | undefined): string | null {
  const adminDescription = description.match(/\bon\s+leave\s*\[([^\[\]]+)\]\s*$/i);
  if (adminDescription?.[1].trim()) return adminDescription[1].trim();
  const selfDescription = description.match(/^you\s+are\s+on\s+(.+)$/i);
  if (selfDescription) {
    const typeName = selfDescription[1].trim();
    return typeName && !/^leave\s*\[/i.test(typeName) ? typeName : null;
  }
  const requestedLeave = description.match(/['’]s\s+(.+?)\s+is\s+(?:approved|pending)\.?$/i);
  if (requestedLeave?.[1].trim()) return requestedLeave[1].trim();
  if (name && description.toLowerCase().startsWith(name.toLowerCase())) {
    const activeLeave = description.slice(name.length).match(/^(?:\s+\([^)]*\))?\s+is on\s+(.+)$/i);
    if (activeLeave?.[1].trim()) return activeLeave[1].trim();
  }
  return null;
}

function colorStyle(red: number, green: number, blue: number): LeaveIndicator['style'] {
  const channels = [red, green, blue];
  const linear = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  const darkText = luminance > 0.179;
  const stripe = channels.map((channel) => Math.round(channel + ((darkText ? 255 : 0) - channel) * 0.45));
  return {
    '--leave-color': `rgb(${channels.join(', ')})`,
    '--leave-stripe': `rgb(${stripe.join(', ')})`,
    '--leave-text': darkText ? '#000000' : '#ffffff',
  };
}

export const unknownLeaveIndicator: LeaveIndicator = {
  key: '',
  name: 'Unknown leave type',
  label: '?',
  style: colorStyle(107, 114, 128),
};

export function leaveIndicator(typeName: string): LeaveIndicator {
  const key = typeName.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  if (!key) return unknownLeaveIndicator;

  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(key)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  }
  const hue = (hash % 3600) / 600;
  const saturation = (60 + ((hash >>> 12) % 21)) / 100;
  const lightness = (35 + ((hash >>> 20) % 31)) / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs((hue % 2) - 1));
  const offset = lightness - chroma / 2;
  const [red, green, blue] = hue < 1 ? [chroma, second, 0]
    : hue < 2 ? [second, chroma, 0]
      : hue < 3 ? [0, chroma, second]
        : hue < 4 ? [0, second, chroma]
          : hue < 5 ? [second, 0, chroma]
            : [chroma, 0, second];
  const channels = [red, green, blue].map((channel) => Math.round((channel + offset) * 255));
  const words = key.toUpperCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const [firstWord, secondWord] = words;
  const letters = firstWord && secondWord
    ? `${Array.from(firstWord)[0]}${Array.from(secondWord)[0]}`
    : Array.from(firstWord ?? key).slice(0, 2).join('');
  return {
    key,
    name: typeName.trim().replace(/\s+/gu, ' '),
    label: letters,
    style: colorStyle(channels[0], channels[1], channels[2]),
  };
}

export type PbrChannel = "albedo" | "normal" | "roughness" | "metallic" | "ao" | "height" | "emissive";

export interface PbrChannelInfo {
  baseName: string;
  channel: PbrChannel;
}

export interface PbrMaterialSet<T> {
  key: string;
  name: string;
  channels: Partial<Record<PbrChannel, T>>;
  count: number;
}

export const pbrChannelLabels: Record<PbrChannel, string> = {
  albedo: "基础色 Albedo",
  normal: "法线 Normal",
  roughness: "粗糙度 Roughness",
  metallic: "金属度 Metallic",
  ao: "环境光遮蔽 AO",
  height: "置换 Height",
  emissive: "自发光 Emissive",
};

const CHANNEL_PATTERNS: Array<{ channel: PbrChannel; regex: RegExp }> = [
  { channel: "albedo", regex: /(?:^|[_\-\s.])(base[_\-\s]?color|albedo|diffuse|diff|col|color|bc)(?:[_\-\s.]?(?:1k|2k|4k|8k|srgb|lin|linear))?$/i },
  { channel: "normal", regex: /(?:^|[_\-\s.])(normal(?:[_\-\s]?(?:gl|dx|opengl|directx))?|nor(?:[_\-\s]?(?:gl|dx))?|nrm|norm|bump)(?:[_\-\s.]?(?:1k|2k|4k|8k))?$/i },
  { channel: "roughness", regex: /(?:^|[_\-\s.])(roughness|rough|rgh)(?:[_\-\s.]?(?:1k|2k|4k|8k))?$/i },
  { channel: "metallic", regex: /(?:^|[_\-\s.])(metallic|metalness|metal|met)(?:[_\-\s.]?(?:1k|2k|4k|8k))?$/i },
  { channel: "ao", regex: /(?:^|[_\-\s.])(ambient[_\-\s]?occlusion|occlusion|occ|ao)(?:[_\-\s.]?(?:1k|2k|4k|8k))?$/i },
  { channel: "height", regex: /(?:^|[_\-\s.])(displacement|disp|height|hgt)(?:[_\-\s.]?(?:1k|2k|4k|8k))?$/i },
  { channel: "emissive", regex: /(?:^|[_\-\s.])(emissive|emission|emit|glow)(?:[_\-\s.]?(?:1k|2k|4k|8k))?$/i },
];

export function stripExtension(filename: string): string {
  return filename.replace(/\.[a-z0-9]{2,5}$/i, "").trim();
}

export function classifyPbrChannel(filename: string): PbrChannelInfo | null {
  const stem = stripExtension(filename);
  if (!stem) return null;
  for (const { channel, regex } of CHANNEL_PATTERNS) {
    const match = stem.match(regex);
    if (match && match.index !== undefined) {
      const rawBase = stem.slice(0, match.index).replace(/[_\-\s.]+$/, "").trim();
      const baseName = rawBase.replace(/[_\-\s.]?(?:1k|2k|4k|8k)$/i, "").trim();
      if (baseName.length > 0) {
        return { baseName, channel };
      }
    }
  }
  return null;
}

export function groupPbrTextureSets<T extends { id: string; name: string }>(items: T[]): PbrMaterialSet<T>[] {
  const groups = new Map<string, { name: string; channels: Partial<Record<PbrChannel, T>> }>();
  for (const item of items) {
    const info = classifyPbrChannel(item.name);
    if (!info) continue;
    const key = info.baseName.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { name: info.baseName, channels: {} };
      groups.set(key, group);
    }
    if (!group.channels[info.channel]) {
      group.channels[info.channel] = item;
    }
  }
  const result: PbrMaterialSet<T>[] = [];
  for (const [key, group] of groups.entries()) {
    const count = Object.keys(group.channels).length;
    if (count >= 2) {
      result.push({ key, name: group.name, channels: group.channels, count });
    }
  }
  return result.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

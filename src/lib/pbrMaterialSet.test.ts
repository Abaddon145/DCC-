import { describe, expect, it } from "vitest";
import { classifyPbrChannel, groupPbrTextureSets } from "./pbrMaterialSet";

describe("pbrMaterialSet", () => {
  it("classifies standard Quixel, PolyHaven, Substance and UE naming conventions", () => {
    expect(classifyPbrChannel("BrickWall_4K_BaseColor.png")).toEqual({ baseName: "BrickWall", channel: "albedo" });
    expect(classifyPbrChannel("BrickWall_4K_Normal_GL.tga")).toEqual({ baseName: "BrickWall", channel: "normal" });
    expect(classifyPbrChannel("BrickWall_4K_Roughness.jpg")).toEqual({ baseName: "BrickWall", channel: "roughness" });
    expect(classifyPbrChannel("MetalPlate-metallic-2k.png")).toEqual({ baseName: "MetalPlate", channel: "metallic" });
    expect(classifyPbrChannel("Rock_AO.webp")).toEqual({ baseName: "Rock", channel: "ao" });
    expect(classifyPbrChannel("Ground_Displacement.png")).toEqual({ baseName: "Ground", channel: "height" });
    expect(classifyPbrChannel("NeonSign_Emissive.png")).toEqual({ baseName: "NeonSign", channel: "emissive" });
    expect(classifyPbrChannel("portrait_photo.jpg")).toBeNull();
  });

  it("groups multi-channel texture sets and ignores standalone images", () => {
    const entries = [
      { id: "1", name: "MossyStone_2K_Albedo.png" },
      { id: "2", name: "MossyStone_2K_Normal.png" },
      { id: "3", name: "MossyStone_2K_Roughness.png" },
      { id: "4", name: "Standalone_Albedo.png" },
      { id: "5", name: "RandomScreenshot.png" },
    ];
    const sets = groupPbrTextureSets(entries);
    expect(sets).toHaveLength(1);
    expect(sets[0].name).toBe("MossyStone");
    expect(sets[0].count).toBe(3);
    expect(sets[0].channels.albedo?.id).toBe("1");
    expect(sets[0].channels.normal?.id).toBe("2");
    expect(sets[0].channels.roughness?.id).toBe("3");
  });
});

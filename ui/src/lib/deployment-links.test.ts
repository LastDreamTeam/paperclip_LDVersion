import { describe, expect, it } from "vitest";
import { deploymentBranch, deploymentRepository, usesBranchUpdates } from "@paperclipai/shared/branch-update";
import { deploymentLinks } from "./deployment-links";

describe("source links", () => {
  it("follows the update channel for code, history, support and versioned tutorials", () => {
    const links = deploymentLinks({ repository: deploymentRepository, branch: deploymentBranch });
    const fork = "https://github.com/LastDreamTeam/paperclip_LDVersion";
    expect(links.repository).toBe(`${fork}/tree/main_ld`);
    expect(links.history).toBe(`${fork}/commits/main_ld`);
    expect(links.feedback).toBe(`${fork}/issues`);
    expect(links.commit("01abcdef")).toBe(`${fork}/commit/01abcdef`);
    expect(links.tutorial).toBe(`${fork}/blob/main_ld/doc/connections/SMOKE-LAB-TUTORIAL.md`);
  });

  it("does not rewrite an unmarked installation", () => {
    expect(usesBranchUpdates(new URL("./", import.meta.url), {})).toBe(false);
    const stock = deploymentLinks(null);
    expect(stock.repository).toBe("https://github.com/paperclipai/paperclip");
    expect(stock.feedback).toBe("https://paperclip.ing/feedback");
    expect(stock.tutorial).toContain("/paperclipai/paperclip/blob/master/");
  });
});

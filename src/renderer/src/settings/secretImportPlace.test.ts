import { describe, expect, it } from "vitest";
import { defaultPlace } from "./secretImportPlace";

// Intent: the captain's answer that the default place is the project whose folder holds the file.
describe("defaultPlace", () => {
  const projects = [
    { name: "shop", path: "/Users/sam/work/shop" },
    { name: "shop-admin", path: "/Users/sam/work/shop/admin" },
    { name: "blog", path: "C:\\Users\\sam\\blog\\" },
  ];

  it("picks the project holding the file, the innermost first", () => {
    expect(defaultPlace("/Users/sam/work/shop/.env", projects)).toBe("shop");
    expect(defaultPlace("/Users/sam/work/shop/admin/.env", projects)).toBe("shop-admin");
  });

  it("reads Windows paths", () => {
    expect(defaultPlace("C:\\Users\\sam\\blog\\.env", projects)).toBe("blog");
  });

  it("is empty for a file outside every project, even one sharing a name prefix", () => {
    expect(defaultPlace("/Users/sam/work/shopping/.env", projects)).toBe("");
    expect(defaultPlace("/tmp/.env", projects)).toBe("");
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve, relative } from "node:path";
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}
for (const file of walk("src").filter((f) => /\.tsx?$/.test(f)))
  for (const match of readFileSync(file, "utf8").matchAll(
    /from ['"]([^'"]+)['"]/g,
  )) {
    const dep = match[1];
    const target = relative(
      resolve("src"),
      resolve(file, "..", dep),
    ).replaceAll("\\", "/");
    const sourceFeature = file.match(/src\/features\/([^/]+)/)?.[1];
    const targetFeature = target.match(/^features\/([^/]+)(.*)/);
    if (
      sourceFeature &&
      targetFeature &&
      sourceFeature !== targetFeature[1] &&
      targetFeature[2]
    )
      throw Error(`${file}: use feature public exports`);
    if (/^shared\//.test(relative("src", file)) && /^features\//.test(target))
      throw Error(`${file}: shared depends on feature`);
  }
console.log("Feature boundaries verified");

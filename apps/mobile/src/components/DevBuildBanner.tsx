import { memo } from "react";

import { isDevBuild } from "../build";
import { Strip } from "../ui";

export { isDevBuild };

/** What a development build says on Pair, Sessions and Settings (see src/build.ts for why). */
export const DEV_BUILD_WARNING = "Development build — don't pair with your everyday Mac";

/** The amber strip a development build shows on Pair, Sessions and Settings; nothing in a release build. */
export const DevBuildBanner = memo(function DevBuildBanner({ inset = false }: { inset?: boolean }) {
  if (!isDevBuild()) return null;
  return (
    <Strip tone="amber" label={DEV_BUILD_WARNING} inset={inset}>
      {DEV_BUILD_WARNING}
    </Strip>
  );
});

// Runs a full Eclipse import: repositories → extensions → library/progress → streak → settings.
import {
  addStore,
  changeExtension,
  fetchExtensions,
  getRestoreStatus,
  gql,
  listStores,
  restoreBackup,
  type RestoreStatus,
} from "../api";
import { importActivity, type ActivityEntry } from "../activity";
import { updateSettings } from "../settings";
import { eclipseActivity, pkgToSlug, type ConvertOptions, planImport, readEclipseBackup, toMihonBackup, type ImportPlan } from "./eclipse";

export interface ImportProgress {
  step: string;
  detail?: string;
}

export interface ImportResult {
  plan: ImportPlan;
  missingExtensions: string[];
  warnings: string[];
}

export function previewEclipseBackup(bytes: Uint8Array): ImportPlan {
  return planImport(readEclipseBackup(bytes));
}

export async function runEclipseImport(
  bytes: Uint8Array,
  onProgress: (p: ImportProgress) => void,
  options: ConvertOptions = {},
): Promise<ImportResult> {
  const backup = readEclipseBackup(bytes);
  const plan = planImport(backup);
  const warnings: string[] = [];

  // 1. Extension repositories (e.g. Keiyoushi).
  onProgress({ step: "Adding extension repositories" });
  const stores = await listStores();
  for (const repo of plan.repos) {
    if (stores.some((s) => s.indexUrl === repo.url)) continue;
    try {
      await addStore(repo.url);
    } catch (e) {
      warnings.push(`Couldn't add the ${repo.name} repository: ${(e as Error).message}`);
    }
  }

  // 2. The extensions your series come from.
  onProgress({ step: "Installing your sources" });
  const extensions = await fetchExtensions();
  const missingExtensions: string[] = [];
  for (const slug of plan.pkgSlugs) {
    const ext = extensions.find((e) => pkgToSlug(e.pkgName) === slug);
    if (!ext) {
      missingExtensions.push(slug.replace("eu-kanade-tachiyomi-extension-", ""));
      continue;
    }
    if (ext.isInstalled) continue;
    onProgress({ step: "Installing your sources", detail: ext.name });
    try {
      await changeExtension(ext.pkgName, "install");
    } catch (e) {
      warnings.push(`Couldn't install ${ext.name}: ${(e as Error).message}`);
      missingExtensions.push(ext.name);
    }
  }

  // 3. Library, chapters, read progress and history, through a Mihon-format restore.
  onProgress({ step: "Restoring your library and progress" });
  const jobId = await restoreBackup(new Blob([toMihonBackup(backup, options) as BlobPart]), "eclipse-import.tachibk");
  let status: RestoreStatus | null = null;
  for (let i = 0; i < 600; i++) {
    status = await getRestoreStatus(jobId).catch(() => null);
    if (status) {
      onProgress({
        step: "Restoring your library and progress",
        detail: status.totalManga ? `${status.mangaProgress} of ${status.totalManga} series` : undefined,
      });
      if (status.state === "SUCCESS" || status.state === "FAILURE") break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (status?.state === "FAILURE") throw new Error("The engine couldn't restore the library.");

  // 4. Reading activity for the streak, matched to the restored series.
  onProgress({ step: "Bringing over your reading streak" });
  const activity = eclipseActivity(backup);
  // Your library is already restored at this point, so a problem here or below is a warning, not a failure.
  if (activity.length) try {
    const d = await gql<{ mangas: { nodes: { id: number; sourceId: string; url: string }[] } }>(
      `query($ids: [LongString!]) { mangas(filter: { sourceId: { in: $ids } }) { nodes { id sourceId url } } }`,
      { ids: [...new Set(activity.map((a) => a.sourceId))] },
    );
    const idFor = new Map(d.mangas.nodes.map((m) => [`${m.sourceId}|${m.url}`, m.id]));
    const entries: ActivityEntry[] = [];
    for (const a of activity) {
      const mangaId = idFor.get(`${a.sourceId}|${a.url}`);
      if (mangaId === undefined) continue;
      entries.push({ date: a.date, mangaId, pages: a.pages, chapters: a.chapters, minutes: a.minutes });
    }
    await importActivity(entries);
  } catch (e) {
    warnings.push(`Your reading streak couldn't be brought over: ${(e as Error).message}`);
  }

  // 5. Settings: main source and reading mode, as you had them in Eclipse.
  onProgress({ step: "Applying your settings" });
  try {
    await updateSettings({
      ...(plan.mainSourceId ? { mainSourceId: plan.mainSourceId } : {}),
      ...(plan.readerMode ? { readerMode: plan.readerMode } : {}),
    });
  } catch (e) {
    warnings.push(`Your Eclipse settings couldn't be applied: ${(e as Error).message}`);
  }

  return { plan, missingExtensions, warnings };
}

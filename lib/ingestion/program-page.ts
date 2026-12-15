import { prepareContent, SHELL_WARNING_CODE, SHELL_WARNING_CODE_EMBEDDED } from '@kontourai/traverse';
import { fetchSource, type FetchResult, type FetchSourceOptions, type SourceConfig } from '@kontourai/traverse/fetch';

// A loading screen can contain hidden error copy. Keep it out of the model,
// the unchanged-content cache and the list of successfully checked calendars.
function loadingScreen(result: FetchResult) {
  const page = result.snapshot;
  if (page?.contentType !== 'html') return false;
  const { text, warnings = [] } = prepareContent(page.body, 'html');
  if (warnings.some((warning) => warning.startsWith(SHELL_WARNING_CODE + ':'))) return true;
  return page.rendered && !text?.trim() &&
    !warnings.some((warning) => warning.startsWith(SHELL_WARNING_CODE_EMBEDDED + ':'));
}

export async function fetchProgramPage(config: SourceConfig, options: FetchSourceOptions): Promise<FetchResult> {
  const policy = config.render ? 'always' : 'on-shell-warning';
  const source = { ...config, render: undefined };
  let result = await fetchSource({ ...source, renderPolicy: policy }, options);
  // Traverse skips shell detection on a 304. An older stored shell says
  // nothing about today's JavaScript data, even with the same HTTP validator.
  if (result.snapshot?.notModified && loadingScreen(result)) {
    result = await fetchSource({ ...source, revalidate: false, renderPolicy: 'always' }, options);
  }
  const escalation = result.renderEscalation;
  if (escalation?.renderError) return { error: escalation.renderError, renderEscalation: escalation };
  if (
    escalation?.outcome === 'renderer-unavailable-fallback' ||
    escalation?.outcome === 'render-failed-fallback' ||
    (result.snapshot?.rendered && loadingScreen(result))
  ) {
    return {
      error: { kind: 'invalid-config', message: 'renderImpl required to load program content. Check the provider page in a browser.' },
      renderEscalation: escalation,
    };
  }
  return result;
}

import type { McpAttachmentScope } from '../mcp/attachment-target.js';
import type { McpRegistrationSelection } from '../mcp/registration-review.js';
import { wrapRows, type PopupContent, type PopupOrigin } from './frame-model.js';
import type { OperatorSettingsPort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import { scrubPopupText } from './popup-text.js';
import { startPopupWork, type PopupWorkOwner } from './popup-work.js';
import { SETTINGS_REPORT_WIDTH } from './settings-path.js';

const SCOPE = 0;
const DISCOVERY_REVIEW = 1;
const TOOLS = 2;
const ATTACH_REVIEW = 3;
const PUBLISH = 4;
const NEXT = 'review';

function report(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    lines: lines.flatMap((line) => wrapRows(scrubPopupText(line), SETTINGS_REPORT_WIDTH)),
    page: true,
  };
}

export function openMcpAttachmentEditor(
  parent: PopupContext,
  origin: PopupOrigin,
  selection: McpRegistrationSelection,
  prepare: NonNullable<OperatorSettingsPort['mcpAttach']>,
  owner: PopupWorkOwner | undefined,
  refresh: () => void,
): void {
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  let available: readonly string[] = [];
  const chosen = new Set<string>();
  let work: AbortController | undefined;
  const showTools = (context: PopupContext, selected?: string) => {
    context.setContent(
      TOOLS,
      {
        kind: 'list',
        lead: 'Toggle the exact tools to attach.',
        initialRow: selected,
        rows: [
          ...available.map((id) => ({
            id,
            label: id,
            tag: chosen.has(id) ? 'selected' : undefined,
          })),
          { id: NEXT, label: 'Review selected tools', pinned: true },
        ],
      },
      [],
      'choose',
    );
  };
  const begin = (context: PopupContext) => {
    work?.abort();
    work = new AbortController();
    return AbortSignal.any([work.signal, context.signal]);
  };
  const refuse = (context: PopupContext, step: number, signal: AbortSignal) => {
    if (!signal.aborted && context.stepIndex() === step)
      context.setContent(
        step,
        report(['The MCP connection or approval changed. Go back and review it again.']),
        [],
        false,
      );
  };
  parent.openChild(
    {
      id: 'mcp-attachment-review',
      title: 'Attach MCP tools to built-in chat',
      origin,
      steps: [
        {
          name: 'Scope',
          content: {
            kind: 'list',
            rows: [
              { id: 'project', label: 'This project' },
              ...(selection.source === 'operator' ? [{ id: 'operator', label: 'Operator' }] : []),
            ],
          },
          enter: 'choose',
        },
        {
          name: 'Discovery review',
          back: SCOPE,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'discover' },
          enter: 'review',
        },
        { name: 'Choose tools', back: DISCOVERY_REVIEW, content: report([]), enter: 'choose' },
        {
          name: 'Attachment review',
          back: TOOLS,
          content: report([]),
          holds: 'chord',
          chordOnDemand: true,
          chord: { verb: 'attach' },
          enter: 'review',
        },
        { name: 'Attachment result', back: ATTACH_REVIEW, content: report([]) },
      ],
    },
    {
      enter(context, row) {
        const step = context.stepIndex();
        if (step === SCOPE) {
          const scope: McpAttachmentScope | undefined =
            row?.id === 'project' || row?.id === 'operator' ? row.id : undefined;
          if (scope === undefined) return;
          context.setContent(
            DISCOVERY_REVIEW,
            { kind: 'loading', what: 'Preparing local program review' },
            [],
            false,
          );
          context.goToStep(DISCOVERY_REVIEW);
          const signal = begin(context);
          prepared = undefined;
          startPopupWork(
            owner,
            async () => {
              const next = await prepare(selection, scope, signal);
              if (signal.aborted || context.stepIndex() !== DISCOVERY_REVIEW) return;
              prepared = next;
              context.setContent(DISCOVERY_REVIEW, report(next.lines), [], 'review');
            },
            () => refuse(context, DISCOVERY_REVIEW, signal),
          );
          return;
        }
        if (step === TOOLS && row?.id === NEXT && chosen.size > 0 && prepared !== undefined) {
          context.setContent(
            ATTACH_REVIEW,
            report([
              ...prepared.lines,
              'Run a fresh check and attach these tools if their identity and schema still match:',
              ...chosen,
            ]),
            [],
            'review',
          );
          context.goToStep(ATTACH_REVIEW);
          return;
        }
        if (step === TOOLS && row !== undefined && available.includes(row.id)) {
          if (chosen.has(row.id)) chosen.delete(row.id);
          else chosen.add(row.id);
          showTools(context, row.id);
          return;
        }
        if (
          (step === DISCOVERY_REVIEW || step === ATTACH_REVIEW) &&
          prepared !== undefined &&
          context.reportRead()
        )
          context.armReviewedChord();
      },
      chord(context) {
        const review = prepared;
        if (review === undefined) return;
        if (context.stepIndex() === DISCOVERY_REVIEW) {
          context.setContent(TOOLS, { kind: 'loading', what: 'Discovering MCP tools' }, [], false);
          context.goToStep(TOOLS);
          const signal = begin(context);
          chosen.clear();
          available = [];
          startPopupWork(
            owner,
            async () => {
              const result = await review.discover(signal);
              if (signal.aborted || context.stepIndex() !== TOOLS) return;
              available = result;
              showTools(context);
            },
            () => refuse(context, TOOLS, signal),
          );
          return;
        }
        if (context.stepIndex() !== ATTACH_REVIEW) return;
        context.setContent(
          PUBLISH,
          { kind: 'loading', what: 'Rechecking and attaching MCP tools' },
          [],
          false,
        );
        context.goToStep(PUBLISH);
        const signal = begin(context);
        startPopupWork(
          owner,
          async () => {
            await review.publish([...chosen], signal);
            if (!context.signal.aborted)
              context.close('MCP tools attached for eligible chat sessions.');
            refresh();
          },
          () => refuse(context, PUBLISH, signal),
        );
      },
      stepChanged() {
        work?.abort();
      },
    },
  );
}

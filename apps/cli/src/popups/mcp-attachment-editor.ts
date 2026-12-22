import {
  McpDetachRequired,
  McpListingUnavailable,
  McpAttachmentTooLargeError,
} from '../mcp/attachment-authority.js';
import { isOwnedStorageFailure, McpAuthorityDatabaseError } from '@relavium/db';
import { McpError } from '@relavium/mcp';

import { McpConnectionFailedError } from '../engine/mcp-servers.js';
import { ConfigError } from '../config/errors.js';
import { CliError } from '../process/cli-error.js';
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
  hint?: string,
): void {
  let prepared: Awaited<ReturnType<typeof prepare>> | undefined;
  let available: readonly string[] = [];
  const chosen = new Set<string>();
  let work: AbortController | undefined;
  let selectedScope: McpAttachmentScope | undefined;
  let observed = false;
  const showTools = (context: PopupContext, selected?: string) => {
    const selectionTag = (id: string) => {
      if (chosen.has(id)) return 'selected';
      if (prepared?.previousIds.includes(id)) return 'saved before';
      return undefined;
    };
    context.setContent(
      TOOLS,
      {
        kind: 'list',
        lead:
          'Toggle the exact tools to attach.' +
          (prepared?.omitted() ? ' ' + prepared.omitted() + ' unavailable or outside scope.' : ''),
        initialRow: selected,
        rows: [
          ...available.map((id) => ({
            id,
            label: id,
            detail: prepared?.summary(id),
            tag: selectionTag(id),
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
  const refuse = (context: PopupContext, step: number, signal: AbortSignal, error?: unknown) => {
    const message =
      error instanceof McpAuthorityDatabaseError && error.reason === 'conflict'
        ? 'The registration or approval changed. Go back to review it again.'
        : error instanceof McpAuthorityDatabaseError || isOwnedStorageFailure(error)
          ? 'Repair the local MCP authority store before trying again.'
          : error instanceof McpConnectionFailedError && error.timedOut
            ? 'The connection timed out. Test the server and check its timeout.'
            : error instanceof McpError || error instanceof McpConnectionFailedError
              ? 'The MCP connection failed. Test the server before trying again.'
              : 'Check the registration, connection and scope before trying again.';
    if (!signal.aborted && context.stepIndex() === step)
      context.setContent(step, report([message]), [], false);
  };
  const reviewWork = (
    context: PopupContext,
    step: number,
    signal: AbortSignal,
    operation: () => Promise<void>,
  ) => {
    startPopupWork(
      owner,
      async () => {
        try {
          await operation();
        } catch (error) {
          if (error instanceof McpListingUnavailable || error instanceof McpDetachRequired) {
            if (!signal.aborted && context.stepIndex() === step)
              context.setContent(step, report([error.message]), [], false);
            return;
          }
          if (error instanceof McpAttachmentTooLargeError) {
            if (!signal.aborted && context.stepIndex() === step) {
              context.goToStep(TOOLS);
              showTools(context, hint && available.includes(hint) ? hint : undefined);
              context.notify(error.message);
            }
            return;
          }
          const known =
            (signal.aborted && Object.is(error, signal.reason)) ||
            error instanceof McpAuthorityDatabaseError ||
            error instanceof McpConnectionFailedError ||
            error instanceof McpError ||
            error instanceof ConfigError ||
            isOwnedStorageFailure(error) ||
            (error instanceof CliError && error.code === 'invalid_invocation');
          if (!known) throw error;
          refuse(context, step, signal, error);
        }
      },
      () => refuse(context, step, signal),
    );
  };
  const prepareReview = (context: PopupContext, scope: McpAttachmentScope) => {
    selectedScope = scope;
    prepared = undefined;
    chosen.clear();
    available = [];
    context.setContent(
      DISCOVERY_REVIEW,
      { kind: 'loading', what: 'Preparing connection review' },
      [],
      false,
    );
    context.goToStep(DISCOVERY_REVIEW);
    const signal = begin(context);
    reviewWork(context, DISCOVERY_REVIEW, signal, async () => {
      const next = await prepare(selection, scope, signal, context.notifyHost);
      if (signal.aborted || context.stepIndex() !== DISCOVERY_REVIEW) return;
      prepared = next;
      context.setContent(DISCOVERY_REVIEW, report(next.lines), [], 'review');
    });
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
              ...(selection.source === 'operator'
                ? [{ id: 'operator', label: 'All projects without a project decision' }]
                : []),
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
          prepareReview(context, scope);
          return;
        }
        if (step === TOOLS && row?.id === NEXT && !chosen.size) {
          context.notify('Select at least one tool to review.');
          return;
        }
        if (step === TOOLS && row?.id === NEXT && chosen.size > 0 && prepared !== undefined) {
          context.setContent(
            ATTACH_REVIEW,
            report([
              ...prepared.attachLines,
              ...prepared.selectionLines([...chosen]),
              'Only tools whose identity and schema still match can be attached.',
              ...[...chosen].map((id) =>
                prepared?.summary(id) ? id + ' · ' + prepared.summary(id) : id,
              ),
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
        ) {
          context.setContent(
            step,
            report(
              step === DISCOVERY_REVIEW
                ? ['Discover reviewed tools?']
                : ['Attach reviewed tools?', `Selected tools ${chosen.size}`],
            ),
            [],
            false,
          );
          context.armReviewedChord();
        }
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
          observed = true;
          reviewWork(context, TOOLS, signal, async () => {
            const result = await review.discover(signal);
            if (signal.aborted || context.stepIndex() !== TOOLS) return;
            available = result;
            showTools(context, hint && available.includes(hint) ? hint : undefined);
          });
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
        reviewWork(context, PUBLISH, signal, async () => {
          let reported = false;
          const committed = () => {
            if (reported) return;
            reported = true;
            const message = 'Selection saved. Refresh tools in idle chats.';
            if (context.signal.aborted) parent.notify(message);
            else context.close(message);
          };
          await review.publish([...chosen], signal, committed);
          committed();
        });
      },
      closed() {
        work?.abort();
        if (observed && !parent.signal.aborted) {
          observed = false;
          refresh();
        }
      },
      stepChanged(context, from, to) {
        work?.abort();
        if (from === TOOLS && to === DISCOVERY_REVIEW && selectedScope) {
          prepareReview(context, selectedScope);
          return;
        }
        // A failed publication can leave every captured revision stale.
        // Refresh local facts only. Discovery still needs its own confirmation.
        if (from === PUBLISH && to === ATTACH_REVIEW && selectedScope)
          prepareReview(context, selectedScope);
      },
    },
  );
}

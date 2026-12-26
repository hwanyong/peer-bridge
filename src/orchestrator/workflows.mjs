import { RpcError, WORKFLOW_TEMPLATES, makeId } from '../protocol.mjs';

function parseReviewVerdict(text) {
  const raw = String(text || '');
  if (/VERDICT\s*:\s*CHANGES_REQUESTED\b/i.test(raw) || /"verdict"\s*:\s*"changes_requested"/i.test(raw)) {
    return { approved: false, verdict: 'CHANGES_REQUESTED' };
  }
  if (/VERDICT\s*:\s*APPROVED\b/i.test(raw) || /"verdict"\s*:\s*"approved"/i.test(raw)) {
    return { approved: true, verdict: 'APPROVED' };
  }
  return { approved: false, verdict: 'CHANGES_REQUESTED' };
}

function formatArtifactLines(report) {
  if (!report || !Array.isArray(report.expected) || report.expected.length === 0) {
    return 'None specified.';
  }
  const present = (report.present || []).map((a) => `- [OK] ${a.path} (${a.size}B)`);
  const missing = (report.missing || []).map((m) => `- [MISSING] ${m}`);
  return [...present, ...missing].join('\n');
}

// 실행(_executeFanoutJoin)과 권한 확인(participantAddresses)이 같은 참가자를 읽는다
const readFanoutTasks = ({ tasks, workers }) =>
  [tasks, workers, []].find(Array.isArray).map((item) => ({ ...item, to: item?.to || item?.target || undefined }))

const readJoinSpec = ({ join_to: joinTo, join_spawn: joinSpawn }) => joinTo || (joinSpawn ? { spawn: joinSpawn } : null)

export class WorkflowOrchestrator {
  constructor(broker) {
    this.broker = broker;
  }

  async _resolveOrSpawnParticipant(spec, { workflowId, defaultRole, cwd, spawnedPeers, caller }) {
    if (!spec) {
      throw new RpcError('INVALID_PARAMS', `Missing participant spec for "${defaultRole}"`);
    }
    if (typeof spec === 'string') {
      return { handle: spec, spawned: false };
    }
    if (spec.to && !spec.spawn) {
      return { handle: spec.to, spawned: false };
    }
    const spawnSpec = spec.spawn || spec;
    const runtime = spawnSpec.runtime;
    if (!runtime) {
      throw new RpcError('INVALID_PARAMS', `Participant "${defaultRole}" requires "to" or "spawn.runtime"`);
    }
    const name = spawnSpec.name || `${defaultRole}-${workflowId.slice(-6)}`;
    const res = await this.broker.spawnPeer({
      ...spawnSpec,
      runtime,
      name,
      cwd: spawnSpec.cwd || cwd || process.cwd(),
      spawned_by: `workflow:${workflowId}`,
      initial_prompt: undefined,
    }, { caller });
    spawnedPeers.push(res.peer.peer_id);
    return { handle: res.peer.handle, peerId: res.peer.peer_id, spawned: true };
  }

  // 참가자마다의 { to, cwd }. 새 세션을 띄우는 참가자가 있으면 null
  participantAddresses(params) {
    const addressOf = (spec) => (typeof spec == 'string' ? spec : (spec?.to && !spec.spawn && spec.to) || null)
    const cwd = params.cwd || process.cwd()
    const joinSpec = readJoinSpec(params)
    const participants =
      String(params.template).toLowerCase() == 'cross-review'
        ? [params.author, params.reviewer].map((spec) => ({ to: addressOf(spec), cwd }))
        : [...readFanoutTasks(params).map((item) => ({ to: addressOf(item.to), cwd: item.cwd || cwd })), ...(joinSpec ? [{ to: addressOf(joinSpec), cwd }] : [])]
    return participants.every(({ to }) => to) ? participants : null
  }

  // 작업을 맡기는 쪽의 이름. 제한된 세션이 시작했으면 coordinator 에 적은 이름 대신 그 세션이다
  _delegator(workflowId, params, caller) {
    return this.broker.limitedSender(caller) || params.coordinator || { runtime: 'cli', name: `workflow:${workflowId}` }
  }

  async _cleanupSpawnedPeers(spawnedPeers, { autoClose }) {
    if (!autoClose || !spawnedPeers.length) return [];
    const closed = [];
    for (const peerId of spawnedPeers) {
      try {
        await this.broker.closePeer({
          target: peerId,
          policy: 'archive',
          reason: 'Workflow ephemeral peer cleanup',
        });
        closed.push(peerId);
      } catch {
        // ignore cleanup failures
      }
    }
    return closed;
  }

  async _notifyCoordinator(wf, summaryText) {
    if (!wf.coordinator_handle || wf.spec?.notify_on_finish === false) return null;
    try {
      return await this.broker.sendMessage({
        to: wf.coordinator_handle,
        from: { runtime: 'cli', name: `workflow:${wf.template}` },
        kind: 'reply',
        reply_expected: false,
        body: `<workflow-result workflow-id="${wf.workflow_id}" template="${wf.template}" status="${wf.status}">\n${summaryText}\n</workflow-result>`,
      }, { skipNoReplyGuard: true, skipHopGuard: true });
    } catch {
      return null;
    }
  }

  async _executeCrossReview(workflowId, params, caller) {
    const cwd = params.cwd || process.cwd();
    const maxRounds = Math.max(1, Math.min(5, Number(params.max_rounds ?? 2)));
    const expectedArtifacts = Array.isArray(params.expected_artifacts) ? params.expected_artifacts : [];
    const acceptanceCriteria = Array.isArray(params.acceptance_criteria) ? params.acceptance_criteria : [];
    const requireArtifacts = Boolean(params.require_artifacts);
    const autoClose = params.auto_close !== false;
    const timeoutMs = Number(params.timeout_ms ?? 180_000);
    const taskPrompt = String(params.prompt || params.task || '').trim();
    const spawnedPeers = [];
    const rounds = [];
    const taskIds = [];

    try {
      if (!taskPrompt) {
        throw new RpcError('INVALID_PARAMS', 'cross-review requires "prompt" (or "task")');
      }
      const author = await this._resolveOrSpawnParticipant(params.author, {
        workflowId,
        defaultRole: 'author',
        cwd,
        spawnedPeers,
        caller,
      });
      const reviewer = await this._resolveOrSpawnParticipant(params.reviewer, {
        workflowId,
        defaultRole: 'reviewer',
        cwd,
        spawnedPeers,
        caller,
      });

      this.broker.db.updateWorkflow(workflowId, {
        state: { phase: 'author_draft', author: author.handle, reviewer: reviewer.handle, round: 0 },
      });

      const draftTask = await this.broker.delegateTask({
        to: author.handle,
        from: this._delegator(workflowId, params, caller),
        title: params.name || 'Cross-Review Draft',
        prompt: taskPrompt,
        expected_artifacts: expectedArtifacts,
        acceptance_criteria: acceptanceCriteria,
        require_artifacts: false,
        notify_on_finish: false,
        workflow_id: workflowId,
        step_key: 'author_draft',
        cwd,
        wait: true,
        timeout_ms: timeoutMs,
      });
      taskIds.push(draftTask.request_id);
      if (draftTask.status !== 'completed') {
        throw new Error(draftTask.error || `Author draft task failed (${draftTask.status})`);
      }

      let latestOutput = draftTask.result_summary || '';
      let latestArtifacts = draftTask.artifact_report || null;
      let approved = false;
      let roundsUsed = 0;

      for (let round = 1; round <= maxRounds; round++) {
        roundsUsed = round;
        this.broker.db.updateWorkflow(workflowId, {
          state: { phase: `review_round_${round}`, author: author.handle, reviewer: reviewer.handle, round },
        });

        const reviewPrompt = [
          `Cross-review round ${round}/${maxRounds} for workflow ${workflowId}.`,
          `Original Task:\n${taskPrompt}`,
          `Author (${author.handle}) Latest Output:\n${latestOutput}`,
          `Artifact Verification:\n${formatArtifactLines(latestArtifacts)}`,
          `Inspect the output and artifacts carefully. End your response with either "VERDICT: APPROVED" or "VERDICT: CHANGES_REQUESTED" followed by concrete actionable feedback.`,
        ].join('\n\n');

        const reviewTask = await this.broker.delegateTask({
          to: reviewer.handle,
          from: author.handle,
          title: `Cross-Review Round ${round}`,
          prompt: reviewPrompt,
          notify_on_finish: false,
          workflow_id: workflowId,
          step_key: `review_round_${round}`,
          cwd,
          wait: true,
          timeout_ms: timeoutMs,
        });
        taskIds.push(reviewTask.request_id);
        if (reviewTask.status !== 'completed') {
          throw new Error(reviewTask.error || `Reviewer round ${round} failed (${reviewTask.status})`);
        }

        const verdictInfo = parseReviewVerdict(reviewTask.result_summary);
        rounds.push({
          round,
          review_task_id: reviewTask.request_id,
          verdict: verdictInfo.verdict,
          feedback: reviewTask.result_summary || '',
          revision_task_id: null,
        });

        if (verdictInfo.approved) {
          if (requireArtifacts && latestArtifacts && !latestArtifacts.verified) {
            throw new Error(
              `Approved by reviewer, but required artifacts are missing: ${latestArtifacts.missing.join(', ')}`,
            );
          }
          approved = true;
          break;
        }

        if (round < maxRounds) {
          this.broker.db.updateWorkflow(workflowId, {
            state: { phase: `author_revise_${round}`, author: author.handle, reviewer: reviewer.handle, round },
          });

          const revisePrompt = [
            `Reviewer (${reviewer.handle}) requested changes in round ${round}/${maxRounds}.`,
            `Reviewer Feedback:\n${reviewTask.result_summary || ''}`,
            `Please address all feedback and update any expected artifacts.`,
          ].join('\n\n');

          const reviseTask = await this.broker.delegateTask({
            to: author.handle,
            from: reviewer.handle,
            title: `Cross-Review Revision ${round}`,
            prompt: revisePrompt,
            expected_artifacts: expectedArtifacts,
            acceptance_criteria: acceptanceCriteria,
            require_artifacts: false,
            notify_on_finish: false,
            workflow_id: workflowId,
            step_key: `author_revise_${round}`,
            cwd,
            wait: true,
            timeout_ms: timeoutMs,
          });
          taskIds.push(reviseTask.request_id);
          if (reviseTask.status !== 'completed') {
            throw new Error(reviseTask.error || `Author revision ${round} failed (${reviseTask.status})`);
          }
          rounds[rounds.length - 1].revision_task_id = reviseTask.request_id;
          latestOutput = reviseTask.result_summary || '';
          latestArtifacts = reviseTask.artifact_report || null;
        }
      }

      const closedPeers = await this._cleanupSpawnedPeers(spawnedPeers, { autoClose });
      const result = {
        template: 'cross-review',
        author: author.handle,
        reviewer: reviewer.handle,
        approved,
        status_detail: approved ? 'approved' : 'max_rounds_reached',
        rounds_used: roundsUsed,
        max_rounds: maxRounds,
        final_output: latestOutput,
        artifact_report: latestArtifacts,
        rounds,
        task_ids: taskIds,
        closed_ephemeral_peers: closedPeers,
      };
      const updated = this.broker.db.updateWorkflow(workflowId, {
        status: 'completed',
        state: { phase: 'done', approved, rounds_used: roundsUsed },
        result,
      });
      await this._notifyCoordinator(
        updated,
        `Cross-review finished (approved=${approved}, rounds=${roundsUsed}/${maxRounds}).\nFinal Output:\n${latestOutput}`,
      );
      return updated;
    } catch (err) {
      await this._cleanupSpawnedPeers(spawnedPeers, { autoClose });
      const failed = this.broker.db.updateWorkflow(workflowId, {
        status: 'failed',
        error: err.message,
        result: { template: 'cross-review', rounds, task_ids: taskIds },
      });
      await this._notifyCoordinator(failed, `Cross-review failed: ${err.message}`);
      return failed;
    }
  }

  async _executeFanoutJoin(workflowId, params, caller) {
    const cwd = params.cwd || process.cwd();
    const tasksSpec = readFanoutTasks(params)
    const autoClose = params.auto_close !== false;
    const timeoutMs = Number(params.timeout_ms ?? 180_000);
    const spawnedPeers = [];
    const taskIds = [];

    try {
      if (tasksSpec.length === 0) {
        throw new RpcError('INVALID_PARAMS', 'fanout-join requires a non-empty "tasks" (or "workers") array');
      }
      const prepared = [];
      for (let i = 0; i < tasksSpec.length; i++) {
        const item = tasksSpec[i];
        const label = item.label || `worker-${i + 1}`;
        const participant = await this._resolveOrSpawnParticipant(
          item.to ? item.to : item.spawn ? { spawn: item.spawn } : null,
          { workflowId, defaultRole: label, cwd: item.cwd || cwd, spawnedPeers, caller },
        );
        prepared.push({ index: i, label, participant, item });
      }

      this.broker.db.updateWorkflow(workflowId, {
        state: {
          phase: 'fanout',
          total: prepared.length,
          workers: prepared.map((p) => ({ label: p.label, handle: p.participant.handle })),
        },
      });

      const settled = await Promise.allSettled(
        prepared.map(async ({ label, participant, item }) => {
          const t = await this.broker.delegateTask({
            to: participant.handle,
            from: this._delegator(workflowId, params, caller),
            title: item.title || `${params.name || 'Fan-out'}: ${label}`,
            prompt: item.prompt,
            expected_artifacts: item.expected_artifacts || [],
            acceptance_criteria: item.acceptance_criteria || [],
            require_artifacts: Boolean(item.require_artifacts),
            notify_on_finish: false,
            workflow_id: workflowId,
            step_key: label,
            cwd: item.cwd || cwd,
            wait: true,
            timeout_ms: item.timeout_ms || timeoutMs,
          });
          taskIds.push(t.request_id);
          return { label, handle: participant.handle, task: t };
        }),
      );

      const branches = [];
      let succeededCount = 0;
      let failedCount = 0;
      for (let i = 0; i < settled.length; i++) {
        const s = settled[i];
        const meta = prepared[i];
        if (s.status === 'fulfilled') {
          const { label, handle, task } = s.value;
          const ok = task.status === 'completed';
          if (ok) succeededCount++;
          else failedCount++;
          branches.push({
            label,
            handle,
            request_id: task.request_id,
            status: task.status,
            summary: task.result_summary || '',
            artifact_report: task.artifact_report || null,
            error: task.error || null,
          });
        } else {
          failedCount++;
          branches.push({
            label: meta.label,
            handle: meta.participant.handle,
            request_id: null,
            status: 'failed',
            summary: '',
            artifact_report: null,
            error: s.reason?.message || String(s.reason),
          });
        }
      }

      let joinResult = null;
      const joinSpec = readJoinSpec(params)
      if (joinSpec) {
        const joinPeer = await this._resolveOrSpawnParticipant(joinSpec, {
          workflowId,
          defaultRole: 'join',
          cwd,
          spawnedPeers,
          caller,
        });
        this.broker.db.updateWorkflow(workflowId, {
          state: { phase: 'join', join_peer: joinPeer.handle, succeeded: succeededCount, failed: failedCount },
        });

        const branchDigest = branches
          .map(
            (b) =>
              `### ${b.label} (${b.handle}) [${b.status}]\nSummary: ${b.summary || b.error || '(empty)'}\nArtifacts:\n${formatArtifactLines(b.artifact_report)}`,
          )
          .join('\n\n');
        const joinPrompt = [
          params.join_prompt || 'Synthesize the parallel worker outputs below into a concise unified report.',
          branchDigest,
        ].join('\n\n');

        const joinTask = await this.broker.delegateTask({
          to: joinPeer.handle,
          from: this._delegator(workflowId, params, caller),
          title: `${params.name || 'Fan-out'} Join Synthesis`,
          prompt: joinPrompt,
          expected_artifacts: params.join_expected_artifacts || [],
          require_artifacts: Boolean(params.join_require_artifacts),
          notify_on_finish: false,
          workflow_id: workflowId,
          step_key: 'join',
          cwd,
          wait: true,
          timeout_ms: timeoutMs,
        });
        taskIds.push(joinTask.request_id);
        joinResult = {
          handle: joinPeer.handle,
          request_id: joinTask.request_id,
          status: joinTask.status,
          summary: joinTask.result_summary || '',
          artifact_report: joinTask.artifact_report || null,
          error: joinTask.error || null,
        };
      }

      const closedPeers = await this._cleanupSpawnedPeers(spawnedPeers, { autoClose });
      const overallStatus =
        failedCount > 0 && succeededCount === 0
          ? 'failed'
          : joinResult && joinResult.status !== 'completed'
            ? 'failed'
            : 'completed';

      const result = {
        template: 'fanout-join',
        total: branches.length,
        succeeded: succeededCount,
        failed: failedCount,
        branches,
        join: joinResult,
        synthesized_output: joinResult?.summary || null,
        task_ids: taskIds,
        closed_ephemeral_peers: closedPeers,
      };

      const updated = this.broker.db.updateWorkflow(workflowId, {
        status: overallStatus,
        state: { phase: 'done', succeeded: succeededCount, failed: failedCount },
        result,
        error: overallStatus === 'failed' ? joinResult?.error || 'All fan-out branches failed' : null,
      });

      const summaryLine = joinResult
        ? `Fan-out/Join finished (${succeededCount}/${branches.length} succeeded).\nSynthesis (${joinResult.handle}):\n${joinResult.summary}`
        : `Fan-out finished (${succeededCount}/${branches.length} succeeded).`;
      await this._notifyCoordinator(updated, summaryLine);
      return updated;
    } catch (err) {
      await this._cleanupSpawnedPeers(spawnedPeers, { autoClose });
      const failed = this.broker.db.updateWorkflow(workflowId, {
        status: 'failed',
        error: err.message,
        result: { template: 'fanout-join', task_ids: taskIds },
      });
      await this._notifyCoordinator(failed, `Fan-out/Join failed: ${err.message}`);
      return failed;
    }
  }

  // caller 는 시작한 세션이다. spec 의 started_by 에 적어 나중에 그 세션이나 그 조상이 취소할 수 있게 한다
  async runWorkflow({ started_by: _given, ...params } = {}, { caller = null } = {}) {
    const template = String(params.template || '').toLowerCase();
    if (!WORKFLOW_TEMPLATES.has(template)) {
      throw new RpcError(
        'INVALID_PARAMS',
        `Unsupported workflow template "${params.template}". Use "cross-review" or "fanout-join".`,
      );
    }

    const workflowId = params.workflow_id || makeId('wf');
    const wf = this.broker.db.insertWorkflow({
      workflow_id: workflowId,
      template,
      name: params.name || template,
      status: 'running',
      coordinator_handle: params.coordinator || null,
      spec: caller ? { ...params, started_by: { id: caller.id, parents: caller.parents } } : params,
      state: { phase: 'starting' },
    });

    const execute = async () => {
      const done =
        template === 'cross-review'
          ? await this._executeCrossReview(workflowId, params, caller)
          : await this._executeFanoutJoin(workflowId, params, caller);
      this.broker._resolveWorkflowWaiters(workflowId, done);
      return done;
    };

    if (params.async) {
      execute().catch(() => {});
      return wf;
    }

    return execute();
  }
}

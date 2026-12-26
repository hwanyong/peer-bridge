import path from 'node:path';
import { getProjectLabel, isSameProjectScope } from '../project.mjs';
import { makeHandle, parseAddress } from '../protocol.mjs';
import { matchNativeClaudePeers, scanNativeClaudePeers } from '../runtime/native-claude.mjs';

function formatCandidate(peer) {
  const shortId = (peer.session_id || peer.peer_id || '').slice(0, 8);
  if (peer.cwd) {
    return `${peer.runtime}:${getProjectLabel(peer.cwd)}/${peer.name} (${shortId})`;
  }
  return `${makeHandle(peer)} (${shortId})`;
}

function formatNativeCandidate(nativePeer) {
  const shortId = String(nativePeer.id || '').slice(0, 8);
  return `cc:${nativePeer.name} (${shortId}, native)`;
}

// 이름을 다시 쓰면 닫은 peer 의 행도 같은 이름이다. 끝나지 않은 peer 가 하나라도 있으면 그것만 본다
const ENDED_STATES = ['closed', 'archived', 'deleted', 'detached']
const preferOpen = ({ matches, matchType }) => {
  const open = matches.filter(({ state }) => !ENDED_STATES.includes(state))
  return { matches: open.length > 0 ? open : matches, matchType }
}

function matchPeersByQuery(peers, query) {
  const slashIdx = query.lastIndexOf('/');
  if (slashIdx > 0 && slashIdx < query.length - 1) {
    const projPart = query.slice(0, slashIdx);
    const namePart = query.slice(slashIdx + 1);
    const qualified = peers.filter((p) => {
      if (p.name !== namePart || !p.cwd) return false;
      return (
        getProjectLabel(p.cwd) === projPart ||
        path.basename(p.cwd) === projPart ||
        p.cwd.endsWith(`/${projPart}`) ||
        p.cwd.endsWith(`\\${projPart}`)
      );
    });
    if (qualified.length) return { matches: qualified, matchType: 'project_qualified_name' };
  }

  const exactName = peers.filter((p) => p.name === query);
  if (exactName.length) return { matches: exactName, matchType: 'exact_name' };

  const exactId = peers.filter((p) => p.peer_id === query || p.session_id === query);
  if (exactId.length) return { matches: exactId, matchType: 'exact_id' };

  if (query.length >= 6) {
    const prefix = peers.filter(
      (p) =>
        (p.peer_id && p.peer_id.startsWith(query)) ||
        (p.session_id && p.session_id.startsWith(query)),
    );
    if (prefix.length) return { matches: prefix, matchType: 'id_prefix' };
  }

  return { matches: [], matchType: null };
}

export function resolveTarget(db, rawTarget, opts = {}) {
  const parsed = parseAddress(rawTarget);
  if (!parsed.query) {
    return {
      ok: false,
      code: 'INVALID_TARGET',
      message: 'Target address is empty.',
    };
  }

  const includeOffline = Boolean(opts.includeOffline);
  const checkNativeClaude = opts.checkNativeClaude !== false;
  const claudeDir = opts.claudeDir || null;
  const skipNativePidCheck = Boolean(opts.skipNativePidCheck);
  const scopeCwd = opts.cwd || null;

  const activePeers = db.listPeers({
    runtime: parsed.runtime || null,
    includeOffline,
  });

  // Priority 1: explicit <runtime>:<name|id>
  if (parsed.runtime) {
    const { matches, matchType } = preferOpen(matchPeersByQuery(activePeers, parsed.query));
    if (matches.length === 1) {
      return { ok: true, peer: matches[0], match_type: `explicit_${matchType}` };
    }
    if (matches.length > 1) {
      if (scopeCwd) {
        const scoped = matches.filter((p) => p.cwd && isSameProjectScope(p.cwd, scopeCwd));
        if (scoped.length === 1) {
          return { ok: true, peer: scoped[0], match_type: `explicit_project_scoped_${matchType}` };
        }
      }
      const candidates = matches.map(formatCandidate);
      return {
        ok: false,
        code: 'AMBIGUOUS_TARGET',
        candidates,
        message: `Ambiguous target "${rawTarget}". Candidates: ${candidates.join(', ')}`,
      };
    }

    if (parsed.runtime === 'cc' && checkNativeClaude && claudeDir) {
      const nativePeers = scanNativeClaudePeers(claudeDir, { skipPidCheck: skipNativePidCheck });
      const nativeMatches = matchNativeClaudePeers(nativePeers, parsed.query);
      if (nativeMatches.length) {
        return {
          ok: false,
          code: 'NATIVE_ONLY',
          native_matches: nativeMatches,
          message: `Target "${rawTarget}" matches native Claude Code session(s): ${nativeMatches
            .map(formatNativeCandidate)
            .join(', ')}`,
        };
      }
    }

    return {
      ok: false,
      code: 'NOT_FOUND',
      message: `No active ${parsed.runtime} peer matches "${parsed.query}".`,
    };
  }

  // Priority 2 & 3: bare <name> or <id-prefix>
  const { matches, matchType } = preferOpen(matchPeersByQuery(activePeers, parsed.query));

  // Check native Claude peers for collision or passthrough
  let nativeMatches = [];
  if (checkNativeClaude && claudeDir) {
    const nativePeers = scanNativeClaudePeers(claudeDir, { skipPidCheck: skipNativePidCheck });
    nativeMatches = matchNativeClaudePeers(nativePeers, parsed.query);
    // Filter out native peers already registered as the exact same cc session in broker
    const registeredCcSessionIds = new Set(
      matches.filter((m) => m.runtime === 'cc' && m.session_id).map((m) => m.session_id),
    );
    nativeMatches = nativeMatches.filter((n) => !registeredCcSessionIds.has(n.id));
  }

  const externalMatches = matches.filter((m) => m.runtime !== 'cc');
  const brokerCcMatches = matches.filter((m) => m.runtime === 'cc');

  // Native Claude + external broker peer collision!
  if (nativeMatches.length > 0 && externalMatches.length > 0) {
    const candidates = [
      ...nativeMatches.map(formatNativeCandidate),
      ...matches.map(formatCandidate),
    ];
    return {
      ok: false,
      code: 'AMBIGUOUS_TARGET',
      candidates,
      native_matches: nativeMatches,
      broker_matches: matches.map(formatCandidate),
      message: `Name collision for "${rawTarget}" across native Claude and peer-bridge. Specify an explicit prefix: ${candidates.join(', ')}`,
    };
  }

  // Pure native Claude target (preserve 100% native SendMessage)
  if (nativeMatches.length > 0 && matches.length === 0) {
    return {
      ok: false,
      code: 'NATIVE_ONLY',
      native_matches: nativeMatches,
      message: `Target "${rawTarget}" is a native Claude Code peer: ${nativeMatches
        .map(formatNativeCandidate)
        .join(', ')}`,
    };
  }

  // Multiple broker peers (e.g., cc:backend and agy:backend, or duplicate prefix)
  if (matches.length > 1) {
    if (scopeCwd) {
      const scoped = matches.filter((p) => p.cwd && isSameProjectScope(p.cwd, scopeCwd));
      if (scoped.length === 1) {
        return { ok: true, peer: scoped[0], match_type: `project_scoped_${matchType}` };
      }
    }
    const candidates = matches.map(formatCandidate);
    return {
      ok: false,
      code: 'AMBIGUOUS_TARGET',
      candidates,
      message: `Ambiguous target "${rawTarget}". Specify an explicit prefix or longer ID: ${candidates.join(', ')}`,
    };
  }

  if (matches.length === 1) {
    return { ok: true, peer: matches[0], match_type: matchType };
  }

  // Also check if an explicit cc match collided with another native peer
  if (brokerCcMatches.length === 0 && nativeMatches.length === 0) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: `No active peer matches "${rawTarget}".`,
    };
  }

  return {
    ok: false,
    code: 'NOT_FOUND',
    message: `No active peer matches "${rawTarget}".`,
  };
}

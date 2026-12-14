'use strict';

const PERMITTED_DECOMPOSITION_PATTERNS = Object.freeze({
  D: [['C', 'A'], ['B', 'B'], ['D', 'QM']],
  C: [['B', 'A'], ['C', 'QM']],
  B: [['A', 'A'], ['B', 'QM']],
  A: [['A', 'QM']],
});

/**
 * Checks whether an explicit ASIL assignment has HARA justification markers
 * (S0-S3, E0-E4, C0-C3) or hara-verified label.
 */
function evaluateAsilJustification(node) {
  if (!node || !node.explicitAsil) {
    return { status: 'NO_EXPLICIT_ASIL', hasHaraEvidence: false, explanation: 'No explicit ASIL label.' };
  }
  const labels = node.labels || [];
  const desc = String(node.descriptionText || '');
  const hasHaraMarkers =
    labels.includes('hara-verified') ||
    (/\bS[0-3]\b/i.test(desc) && /\bE[0-4]\b/i.test(desc) && /\bC[0-3]\b/i.test(desc));

  if (hasHaraMarkers) {
    return {
      status: 'HARA_EVIDENCE_PRESENT',
      hasHaraEvidence: true,
      explanation: `ASIL ${node.explicitAsil} supported by HARA S/E/C parameters or hara-verified marker.`,
    };
  }
  return {
    status: 'LABEL_ONLY_REQUIRES_HARA_CONFIRMATION',
    hasHaraEvidence: false,
    explanation: `ASIL ${node.explicitAsil} is set via Jira label without HARA S/E/C justification; engineering confirmation required.`,
  };
}

function pairMatchesPattern(parentAsil, siblingAsils) {
  const patterns = PERMITTED_DECOMPOSITION_PATTERNS[parentAsil];
  if (!patterns || siblingAsils.length < 2) return false;
  for (const pat of patterns) {
    const [a, b] = pat;
    if (siblingAsils.includes(a) && siblingAsils.includes(b)) {
      if (a === b) {
        if (siblingAsils.filter((x) => x === a).length >= 2) return true;
      } else {
        return true;
      }
    }
  }
  return false;
}

/**
 * Evaluates ASIL decomposition rigorously:
 * - >= 2 redundant sibling elements under parent
 * - Valid algebraic decomposition pattern (e.g. D -> B+B or C+A or D+QM)
 * - Architectural independence / FFI / DFA evidence markers
 * Never passes solely on siblings.length >= 2.
 */
function evaluateAsilDecomposition(node, graph) {
  const parentKeys = [...(graph.parents.get(node.key) || [])];
  const parentAsil = node.inheritedAsil;
  if (!parentAsil || !PERMITTED_DECOMPOSITION_PATTERNS[parentAsil]) {
    return {
      status: 'NO_PARENT_ASIL',
      valid: false,
      message: 'Cannot verify ASIL decomposition without a valid parent ASIL.',
    };
  }

  let bestSiblings = [];
  for (const pk of parentKeys) {
    const siblings = [...(graph.children.get(pk) || [])]
      .map((ck) => graph.nodes.get(ck))
      .filter((c) => c && c.level === node.level);
    if (siblings.length > bestSiblings.length) bestSiblings = siblings;
  }

  if (bestSiblings.length < 2) {
    return {
      status: 'MISSING_REDUNDANT_SIBLING',
      valid: false,
      message: `Incomplete ASIL decomposition: labelled asil-decomposed (ASIL ${node.explicitAsil} under ASIL ${parentAsil}) with fewer than 2 redundant sibling elements.`,
    };
  }

  const siblingAsils = bestSiblings.map((s) => s.explicitAsil || s.asil || 'QM');
  if (!pairMatchesPattern(parentAsil, siblingAsils)) {
    return {
      status: 'INVALID_PATTERN',
      valid: false,
      message: `Invalid ASIL decomposition pattern: parent ASIL ${parentAsil} cannot decompose into [${siblingAsils.join(', ')}].`,
    };
  }

  const hasArchEvidence = bestSiblings.some((s) => {
    const ls = s.labels || [];
    const d = String(s.descriptionText || '').toLowerCase();
    return (
      ls.includes('ffi-analyzed') ||
      ls.includes('dfa-completed') ||
      ls.includes('arch-independent') ||
      d.includes('freedom from interference') ||
      d.includes('dependent failure analysis') ||
      d.includes('dfa') ||
      d.includes('ffi')
    );
  });

  if (!hasArchEvidence) {
    return {
      status: 'INCOMPLETE_EVIDENCE',
      valid: false,
      message: 'Decomposition evidence incomplete — engineering confirmation required (missing FFI / DFA / architectural independence evidence).',
    };
  }

  return {
    status: 'EVIDENCE_PRESENT_REQUIRES_SIGN_OFF',
    valid: true,
    message: `Decomposition pattern (${parentAsil} -> ${siblingAsils.join(' + ')}) and FFI/DFA markers present; subject to independent safety sign-off.`,
  };
}

/**
 * Detects conflicting ASILs across multiple upstream parents.
 */
function detectAsilConflicts(node, graph) {
  const parentKeys = [...(graph.parents.get(node.key) || [])];
  if (parentKeys.length < 2) return { hasConflict: false, parentAsils: [] };
  const parentAsils = parentKeys
    .map((pk) => {
      const pn = graph.nodes.get(pk);
      return pn && pn.asil ? { key: pk, asil: pn.asil } : null;
    })
    .filter(Boolean);
  const unique = new Set(parentAsils.map((p) => p.asil));
  return {
    hasConflict: unique.size > 1,
    parentAsils,
  };
}

module.exports = {
  PERMITTED_DECOMPOSITION_PATTERNS,
  evaluateAsilJustification,
  evaluateAsilDecomposition,
  detectAsilConflicts,
};

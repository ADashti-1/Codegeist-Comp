'use strict';

const { LEVEL_NAMES, ASIL_RANK, levelFromLabels, asilFromLabels } = require('../model');

const TECH_KEYWORDS = [
  'aeb', 'braking', 'brake', 'radar', 'camera', 'lidar', 'sensor', 'hil', 'sil',
  'can', 'ecu', 'watchdog', 'firmware', 'actuator', 'controller', 'perception',
  'fusion', 'diagnostics', 'verification', 'regression', 'decomposition', 'hazard',
  'torque', 'hydraulic', 'abs', 'esp', 'adas', 'steering', 'redundancy', 'timing',
  'latency', 'fail-safe', 'failsafe', 'calibration', 'mc/dc', 'unit', 'integration',
];

function extractTokens({ summary = '', labels = [], components = [] } = {}) {
  const tokens = new Set();
  for (const c of components || []) {
    const name = typeof c === 'string' ? c : c && c.name;
    if (name) tokens.add(String(name).trim().toLowerCase());
  }
  for (const l of labels || []) {
    const s = String(l).trim().toLowerCase();
    if (!s || s.startsWith('fusa-') || s.startsWith('asil-') || s === 'asil-decomposed') continue;
    tokens.add(s);
  }
  const text = String(summary || '').toLowerCase();
  for (const kw of TECH_KEYWORDS) {
    if (text.includes(kw)) tokens.add(kw);
  }
  return [...tokens];
}

function bumpMapCount(map, key, issueKey, dateIso) {
  if (!key) return;
  const prev = map[key] || { count: 0, evidenceKeys: [], latestDate: null };
  if (!prev.evidenceKeys.includes(issueKey)) prev.evidenceKeys.push(issueKey);
  prev.count += 1;
  if (dateIso && (!prev.latestDate || dateIso > prev.latestDate)) prev.latestDate = dateIso;
  map[key] = prev;
}

/**
 * Builds evidence-backed capability profiles for engineers from actual Jira
 * issues, assignable users, and Teamwork Graph team memberships.
 * Never infers competence from name, job title, or seniority.
 */
function buildCapabilityProfiles(projectIssues = [], assignableUsers = [], teamMembershipsByAccountId = {}, nowMs = Date.now()) {
  const profiles = new Map();
  const issueAssigneeByKey = new Map();

  const ensureProfile = (accountId, displayName, assignable) => {
    if (!accountId) return null;
    if (!profiles.has(accountId)) {
      const teamInfo = teamMembershipsByAccountId && teamMembershipsByAccountId[accountId];
      profiles.set(accountId, {
        accountId,
        displayName: displayName || accountId,
        assignable: Boolean(assignable),
        active: true,
        completedIssues: [],
        activeIssues: [],
        safetyExperience: {
          totalSafetyCompleted: 0,
          byAsil: { QM: 0, A: 0, B: 0, C: 0, D: 0 },
          highestAsil: null,
          byLevel: {},
          evidenceKeys: [],
          latestEvidenceDate: null,
        },
        technicalDomains: {},
        subsystems: {},
        collaborations: {},
        deliveryMetrics: {
          sampleSize: 0,
          onTimeCount: 0,
          estimateAccuracyAvg: null,
          evidenceAvailable: false,
          evidenceKeys: [],
          latestEvidenceDate: null,
        },
        teams: teamInfo && teamInfo.available
          ? { available: true, teams: teamInfo.teams || [] }
          : { available: false, teams: [] },
        latestEvidenceDate: null,
      });
    } else if (assignable) {
      profiles.get(accountId).assignable = true;
      if (displayName) profiles.get(accountId).displayName = displayName;
    }
    return profiles.get(accountId);
  };

  for (const u of assignableUsers || []) {
    if (!u || !u.accountId) continue;
    const p = ensureProfile(u.accountId, u.displayName, u.active !== false);
    if (p && u.active === false) p.active = false;
  }

  for (const issue of projectIssues || []) {
    const f = issue.fields || {};
    const assignee = f.assignee || issue.assignee;
    if (!assignee || !assignee.accountId) continue;
    issueAssigneeByKey.set(issue.key, assignee.accountId);

    const p = ensureProfile(assignee.accountId, assignee.displayName, false);
    const statusCat = (f.status && f.status.statusCategory && f.status.statusCategory.key) || issue.statusCategory || 'new';
    const issueType = (f.issuetype && f.issuetype.name) || issue.issueType || 'Task';
    const labels = (f.labels || issue.labels || []).map((l) => String(l));
    const components = (f.components || issue.components || []).map((c) => (typeof c === 'string' ? c : c && c.name)).filter(Boolean);
    const level = levelFromLabels(labels);
    const levelName = level !== null ? LEVEL_NAMES[level] : 'Implementation';
    const asil = asilFromLabels(labels);
    const updated = f.updated || issue.updated || null;
    const duedate = f.duedate || issue.duedate || null;
    const summary = f.summary || issue.summary || '';

    if (updated && (!p.latestEvidenceDate || updated > p.latestEvidenceDate)) {
      p.latestEvidenceDate = updated;
    }

    if (statusCat === 'done') {
      const origEstSec = typeof f.timeoriginalestimate === 'number' ? f.timeoriginalestimate : issue.timeOriginalEstimateSeconds;
      const spentSec = typeof f.timespent === 'number' ? f.timespent : issue.timeSpentSeconds;
      const estimatedHours = typeof origEstSec === 'number' && origEstSec > 0 ? Math.round((origEstSec / 3600) * 10) / 10 : null;
      const spentHours = typeof spentSec === 'number' && spentSec > 0 ? Math.round((spentSec / 3600) * 10) / 10 : null;
      const onTime = duedate && updated ? Date.parse(updated) <= Date.parse(duedate) + 86400000 : null;

      p.completedIssues.push({
        key: issue.key,
        summary,
        level,
        levelName,
        asil,
        issueType,
        components,
        labels,
        updated,
        estimatedHours,
        spentHours,
        duedate,
        onTime,
      });

      if (level !== null || asil) {
        p.safetyExperience.totalSafetyCompleted += 1;
        if (asil && p.safetyExperience.byAsil[asil] !== undefined) {
          p.safetyExperience.byAsil[asil] += 1;
          if (!p.safetyExperience.highestAsil || (ASIL_RANK[asil] || 0) > (ASIL_RANK[p.safetyExperience.highestAsil] || 0)) {
            p.safetyExperience.highestAsil = asil;
          }
        }
        p.safetyExperience.byLevel[levelName] = (p.safetyExperience.byLevel[levelName] || 0) + 1;
        p.safetyExperience.evidenceKeys.push(issue.key);
        if (updated && (!p.safetyExperience.latestEvidenceDate || updated > p.safetyExperience.latestEvidenceDate)) {
          p.safetyExperience.latestEvidenceDate = updated;
        }
      }

      for (const tok of extractTokens({ summary, labels, components })) {
        bumpMapCount(p.technicalDomains, tok, issue.key, updated);
      }
      for (const comp of components) {
        bumpMapCount(p.subsystems, comp.toLowerCase(), issue.key, updated);
      }
      const projPrefix = String(issue.key || '').split('-')[0].toLowerCase();
      if (projPrefix) bumpMapCount(p.subsystems, `project:${projPrefix}`, issue.key, updated);

      if (onTime !== null || (estimatedHours !== null && spentHours !== null)) {
        p.deliveryMetrics.sampleSize += 1;
        if (onTime === true) p.deliveryMetrics.onTimeCount += 1;
        if (estimatedHours !== null && spentHours !== null && estimatedHours > 0) {
          const ratio = Math.min(2, Math.max(0.2, estimatedHours / spentHours));
          const prevAvg = p.deliveryMetrics.estimateAccuracyAvg;
          p.deliveryMetrics.estimateAccuracyAvg = prevAvg === null ? ratio : Math.round(((prevAvg + ratio) / 2) * 100) / 100;
        }
        p.deliveryMetrics.evidenceAvailable = true;
        p.deliveryMetrics.evidenceKeys.push(issue.key);
        if (updated && (!p.deliveryMetrics.latestEvidenceDate || updated > p.deliveryMetrics.latestEvidenceDate)) {
          p.deliveryMetrics.latestEvidenceDate = updated;
        }
      }
    } else {
      const estSec = typeof f.timeestimate === 'number' ? f.timeestimate : issue.timeEstimateSeconds;
      const hasEst = typeof estSec === 'number' && estSec > 0;
      const remainingHours = hasEst ? Math.round((estSec / 3600) * 10) / 10 : null;
      const overdue = Boolean(duedate && !Number.isNaN(Date.parse(duedate)) && Date.parse(duedate) < nowMs);
      const priority = String((f.priority && f.priority.name) || issue.priority || '');
      p.activeIssues.push({
        key: issue.key,
        summary,
        statusCategory: statusCat,
        remainingHours,
        unestimated: !hasEst,
        duedate,
        overdue,
        priority,
        components,
        labels,
      });
    }
  }

  // Collaboration graph from linked Jira issues + shared Teamwork Graph teams
  for (const issue of projectIssues || []) {
    const f = issue.fields || {};
    const ownerId = issueAssigneeByKey.get(issue.key);
    if (!ownerId) continue;
    const owner = profiles.get(ownerId);
    if (!owner) continue;
    for (const l of f.issuelinks || []) {
      const other = l.outwardIssue || l.inwardIssue;
      if (!other || !other.key) continue;
      const peerId = issueAssigneeByKey.get(other.key);
      if (!peerId || peerId === ownerId) continue;
      const prev = owner.collaborations[peerId] || { count: 0, evidenceKeys: [], sharedTeams: [] };
      prev.count += 1;
      if (!prev.evidenceKeys.includes(issue.key)) prev.evidenceKeys.push(issue.key);
      owner.collaborations[peerId] = prev;
    }
  }

  const allProfiles = [...profiles.values()];
  for (const a of allProfiles) {
    if (!a.teams.available) continue;
    const aTeamIds = new Set(a.teams.teams.map((t) => t.id).filter(Boolean));
    for (const b of allProfiles) {
      if (a.accountId === b.accountId || !b.teams.available) continue;
      const shared = b.teams.teams.filter((t) => t.id && aTeamIds.has(t.id)).map((t) => t.name || t.id);
      if (shared.length > 0) {
        const prev = a.collaborations[b.accountId] || { count: 0, evidenceKeys: [], sharedTeams: [] };
        prev.sharedTeams = shared;
        a.collaborations[b.accountId] = prev;
      }
    }
  }

  return allProfiles;
}

/**
 * Extracts structured task requirements from a finding/task and safety graph.
 * @param {{ task?: any, finding?: any, graph?: any }} [params]
 */
function extractTaskRequirements({ task = {}, finding = {}, graph = null } = {}) {
  const key = task.findingKey || (task.sourceFinding && task.sourceFinding.key) || finding.key || '';
  const node = graph && graph.nodes && key ? graph.nodes.get(key) : null;
  const targetAsil = task.asil || finding.asil || (node && node.asil) || 'QM';
  const targetLevelName = task.targetLevelName || (node ? LEVEL_NAMES[node.level] : 'Implementation');
  const taskType = task.taskType || 'REMEDIATION';
  const requiresIndependence = Boolean(
    task.requiresIndependence || ((targetAsil === 'C' || targetAsil === 'D') && taskType === 'REVIEW'),
  );
  const authorAccountId = (node && node.assignee && node.assignee.accountId) || null;
  const relatedAccountIds = [];
  if (authorAccountId) relatedAccountIds.push(authorAccountId);
  if (graph && key) {
    const neighbors = [...(graph.parents.get(key) || []), ...(graph.children.get(key) || [])];
    for (const nk of neighbors) {
      const n = graph.nodes.get(nk);
      if (n && n.assignee && n.assignee.accountId && !relatedAccountIds.includes(n.assignee.accountId)) {
        relatedAccountIds.push(n.assignee.accountId);
      }
    }
  }

  const summary = [task.title, task.description, finding.message, node && node.summary].filter(Boolean).join(' ');
  const requiredTokens = extractTokens({
    summary,
    labels: (node && node.labels) || [],
    components: (node && node.components) || [],
  });
  const requiredSubsystems = [];
  if (key) requiredSubsystems.push(`project:${key.split('-')[0].toLowerCase()}`);
  for (const c of (node && node.components) || []) {
    requiredSubsystems.push(String(typeof c === 'string' ? c : c.name).toLowerCase());
  }

  return {
    issueKey: key,
    targetLevelName,
    targetAsil,
    issueType: task.issueType || 'Task',
    taskType,
    requiredTokens,
    requiredSubsystems,
    authorAccountId,
    relatedAccountIds,
    requiresIndependence,
    excludedAccountIds: task.excludedAccountIds || [],
    restrictedAccountIds: task.restrictedAccountIds || [],
    enforceSafetyQualification: Boolean(task.enforceSafetyQualification),
    estimatedEffortHours: typeof task.estimatedEffortHours === 'number' ? task.estimatedEffortHours : 4,
    deadlineIso: task.deadlineIso || null,
    isUrgent: finding.severity === 'blocker' || task.priority === 'High',
  };
}

module.exports = {
  TECH_KEYWORDS,
  extractTokens,
  buildCapabilityProfiles,
  extractTaskRequirements,
};

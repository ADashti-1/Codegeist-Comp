import React from 'react';
import { Lozenge, Link, Inline, Text, Box, xcss } from '@forge/react';

export const asilAppearance = (asil) =>
  asil === 'D' || asil === 'C' ? 'removed' : asil === 'B' || asil === 'A' ? 'moved' : 'default';

export const AsilLozenge = ({ asil }) => (
  <Lozenge appearance={asilAppearance(asil)} isBold={asil === 'D' || asil === 'C'}>
    {asil ? (asil === 'QM' ? 'QM' : `ASIL ${asil}`) : 'No ASIL'}
  </Lozenge>
);

export const severityAppearance = (s) => (s === 'blocker' ? 'removed' : s === 'major' ? 'moved' : 'default');

export const SeverityLozenge = ({ severity }) => (
  <Lozenge appearance={severityAppearance(severity)} isBold={severity === 'blocker'}>
    {severity}
  </Lozenge>
);

export const statusAppearance = (cat) => (cat === 'done' ? 'success' : cat === 'indeterminate' ? 'inprogress' : 'default');

export const ResultLozenge = ({ result }) => (
  <Lozenge appearance={result === 'PASSED' ? 'success' : result === 'FAILED' ? 'removed' : result === 'SUSPECT' ? 'moved' : 'default'} isBold>
    {result === 'SUSPECT' ? 'SUSPECT: re-run' : result}
  </Lozenge>
);

export const IssueLink = ({ issueKey }) => <Link href={`/browse/${issueKey}`}>{issueKey}</Link>;

export const ItemLine = ({ item }) => (
  <Inline space="space.100" alignBlock="center" shouldWrap>
    <Lozenge>{item.levelShort || item.level}</Lozenge>
    <IssueLink issueKey={item.key} />
    <Text>{item.summary}</Text>
    {item.asil ? <AsilLozenge asil={item.asil} /> : null}
  </Inline>
);

const cardStyle = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  backgroundColor: 'elevation.surface.sunken',
});

export const StatCard = ({ label, value, children = null }) => (
  <Box xcss={cardStyle}>
    <Text size="small" color="color.text.subtle">{label}</Text>
    <Text size="large" weight="bold">{String(value)}</Text>
    {children}
  </Box>
);

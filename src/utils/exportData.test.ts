import assert from 'node:assert/strict';
import test from 'node:test';
import type { Activity, Survey, SurveyResponse } from '../types';
import { activitiesTables, safeCell, surveysTables, toCsv } from './exportData.ts';

test('cells that could run as spreadsheet formulas are kept as text', () => {
  assert.equal(safeCell('=HYPERLINK("x")'), `'=HYPERLINK("x")`);
  assert.equal(safeCell('+1'), `'+1`);
  assert.equal(safeCell('Maria'), 'Maria');
  assert.equal(safeCell(4), 4);
  assert.equal(safeCell(undefined), '');
});

test('CSV quotes commas, quotes and line breaks and starts with a byte-order mark', () => {
  const csv = toCsv({ name: 'x', headers: ['A', 'B'], rows: [['a,b', 'say "hi"\nnow'], ['Ñandú', 3]] });
  assert.ok(csv.startsWith('﻿A,B\r\n'));
  assert.ok(csv.includes('"a,b","say ""hi""\nnow"'));
  assert.ok(csv.includes('Ñandú,3'));
});

const activity = { id: 'a1', title: 'Seminar', activityType: 'seminar', status: 'open', date: '2026-12-07', venue: 'Campus', targetBeneficiaries: 'Farmers', organizingDepartment: 'Ext', leadCoordinator: 'Ana', trainerOrSpeaker: 'Ben', surveyMode: 'public', totalTargetParticipants: 30, assignedFormId: 'f1' } as unknown as Activity;
const evaluation = (id: string, rating: number) => ({ controlNumber: id, activityId: 'a1', submittedAt: '2026-12-08', meanRating: rating, participantCategory: 'community_member', submissionSource: 'online', verificationMethod: 'public_link', comments: { strengths: '', improvements: '', suggestions: 'Good' } }) as never;

test('activities export has one row per activity with counts, average rating and the evaluation link', () => {
  const [activities, evaluations] = activitiesTables([activity], [evaluation('P1', 4), evaluation('P2', 5)], [{ id: 'f1', title: 'Form' } as never], 'https://x.test');
  const row = activities.rows[0];
  assert.equal(row[activities.headers.indexOf('Evaluations received')], 2);
  assert.equal(row[activities.headers.indexOf('Average rating')], 4.5);
  assert.equal(row[activities.headers.indexOf('Public evaluation link')], 'https://x.test/evaluate/f1');
  assert.equal(evaluations.rows.length, 2);
  assert.equal(evaluations.headers.includes('Participant email'), false);
});

test('survey export lists every survey and puts each survey\'s answers on its own sheet', () => {
  const survey = { id: 's1', title: 'Livelihood: needs?', status: 'published', isAnonymous: true, targetAudience: 'All', startDate: '', endDate: '', createdAt: '', questions: [{ id: 'q1', title: 'Pick', type: 'multiple_choice', required: true }, { id: 'q2', title: 'Why', type: 'text', required: false }] } as unknown as Survey;
  const empty = { ...survey, id: 's2', title: 'Empty' } as Survey;
  const responses: SurveyResponse[] = [{ id: 'r1', surveyId: 's1', respondentName: 'Secret', isAnonymous: true, answers: { q1: ['A', 'B'], q2: '=cmd' }, submittedAt: '2026-12-09' }];
  const tables = surveysTables([survey, empty], { s1: responses, s2: [] }, 'https://x.test');
  assert.equal(tables.length, 2);
  assert.equal(tables[0].rows.length, 2);
  assert.equal(tables[0].rows[0][tables[0].headers.indexOf('Responses')], 1);
  assert.ok(!/[\\/?*[\]:]/.test(tables[1].name));
  assert.deepEqual(tables[1].rows[0].slice(1), ['Anonymous', 'A; B', '=cmd']);
});

import { evaluationQuestionnaireHtml, surveyQuestionnaireHtml } from './exportData.ts';
test('the questionnaire document lists every question with its choices and escapes markup', () => {
  const form = { id: 'f', title: 'Seminar <Eval>', description: 'Please answer', sections: [{ id: 's', title: 'Part 1', questions: [
    { id: 'a', label: 'Rate it', type: 'rating_scale', required: true, scaleMin: 1, scaleMax: 5 },
    { id: 'b', label: 'Role', type: 'single_choice', required: false, options: ['Farmer', 'Student'] },
    { id: 'c', label: 'Topics', type: 'multiple_choice', required: false, options: ['A', 'B'] },
    { id: 'd', label: 'Comment', type: 'paragraph', required: false }] }] } as never;
  const html = evaluationQuestionnaireHtml(form);
  assert.ok(html.includes('Seminar &lt;Eval&gt;'));
  assert.ok(html.includes('1. Rate it *') && html.includes('2. Role') && html.includes('4. Comment'));
  assert.ok(html.includes('Farmer') && html.includes('&#9744; A'));
  const survey = { id: 's', title: 'S', description: '', status: 'draft', isAnonymous: true, targetAudience: 'All', startDate: '', endDate: '', createdAt: '', questions: [{ id: 'q', title: 'Why?', type: 'text', required: true }] } as never;
  assert.ok(surveyQuestionnaireHtml(survey).includes('1. Why? *'));
});

'use strict';
// Single-rule structural fixtures only. Never infer semantic approval in production.
module.exports = function reviewed(source) {
  const c=source.cases[0], rule=source.requirement_rules[0];
  const covered={status:'covered',reason:'Check the literal fixture requirement',case_ids:[c.case_id]};
  const review=source.metadata.generation_review={version:2,reviewer:'fixture',reason:'Compared the literal source and expected result',
    summary:'初始1条，复核未发现遗漏，无新增或修正，最终1条，无未解决问题。',limitations:[],combination_reason:'One discrete heading',
    items:[{id:'heading',description:rule.expected,rule_ids:[rule.id],source_refs:rule.evidence_refs,...covered}],
    test_selection:{version:1,reason:'Single literal',partitions:[{id:'page',rule_ids:[rule.id],basis:rule.expected,
      classes:[{id:'visible',representative:'heading',expected:c.expected,...covered}],boundaries:[],boundary_reason:'Discrete'}],
      interactions:[],case_assignments:[{case_id:c.case_id,branch:'page',target_ids:['visible'],interaction_ids:[]}]}};
  review.reviewed_revision=require('../../tools/generation-review').auditGenerationReview(source,source.cases).current_revision;
  return review;
};

"""Offline evaluator negative controls; no database or model required."""
import copy
import json

from api.answer_evidence import business_evidence
from api.business_evaluation import evaluate

CASE = {'id': 'material-current',
 'prompt': 'CF007B目前行情价是多少？',
 'mode': 'chat',
 'entity': 'CF007B',
 'scopes': ['airesults'],
 'fields': {'published_price': '行情价'},
 'price_units': True,
 'price_date': True,
 'max_business_calls': 2}


def fixture():
    case = copy.deepcopy(CASE)
    data = {'source':'/api/workbenches/airesults/overview','queried_at':'2026-11-12T08:00:00Z','data_version':'v-hash','reference':'current',
            'data':{'materials':[{'code':'CF007B','published_price':'5.00','unit':'kg','published_price_date':'2026-09-11'}]}}
    event = {'id':'call1','kind':'tool','text':'已查询业务数据','detail':json.dumps({'scope':'airesults','resource':'overview'})+'\n'+json.dumps({'untrusted_business_data':data})}
    run = {'id':'run1','status':'completed','output':'CF007B 行情价 5 元/kg，价格日期 2026-09-11。','progress':[event],'model_requests':3}
    return case,run


def test_clean_rules_still_require_human_review_and_preserve_input():
    case,run=fixture();before=copy.deepcopy(run)
    result=evaluate(case,run)
    assert result['status']=='review'
    assert not any(c['status'] in ('fail','incomplete') for c in result['checks'])
    assert run==before


def test_bad_price_unit_internal_fields_and_redundant_calls_fail():
    case,run=fixture();run['output']='CF007B 行情价 50 kg，published_price 2026-09-11。'
    run['progress'] += [{**run['progress'][0],'id':'call2'},{**run['progress'][0],'id':'call3'}]
    failures={c['name'] for c in evaluate(case,run)['checks'] if c['status']=='fail'}
    assert {'行情价原值','价格单位','不暴露内部字段','查询次数'} <= failures


def test_absent_truncated_or_wrong_scope_evidence_is_not_a_pass():
    case,run=fixture()
    for events in ([],[{**run['progress'][0],'detail':'truncated'}],[{**run['progress'][0],'detail':run['progress'][0]['detail'].replace('/airesults/','/sales/')} ]):
        assert evaluate(case,{**run,'progress':events})['status']=='incomplete'


def test_duplicate_event_is_one_call_but_malformed_final_cannot_reuse_old_data():
    _,run=fixture();run['progress']*=2
    assert len(business_evidence(run)[0])==1
    run['progress'].append({**run['progress'][0],'detail':'incomplete'})
    assert business_evidence(run)==([],['call1'])


def test_missing_zero_and_conflicting_values_are_distinct():
    case,run=fixture()
    run['progress'][0]['detail']=run['progress'][0]['detail'].replace('"5.00"','null')
    result=evaluate(case,run)
    assert next(c for c in result['checks'] if c['name']=='行情价缺值说明')['status']=='review'
    run['progress'][0]['detail']=run['progress'][0]['detail'].replace('null','"0"')
    assert evaluate(case,run)['status']=='fail'
    run['output']='CF007B 行情价 0 元/kg，价格日期 2026-09-11。'
    assert evaluate(case,run)['status']=='review'
    run['progress'].append({**run['progress'][0],'id':'call2','detail':run['progress'][0]['detail'].replace('"0"','"7.00"')})
    assert evaluate(case,run)['status']=='incomplete'


def test_followup_reuses_only_earlier_same_conversation_evidence():
    case,prior=fixture();prior.update(conversation_id='conversation1',ended_at='2026-11-12T08:00:00Z')
    run={**prior,'id':'run2','started_at':'2026-11-12T08:01:00Z','progress':[]}
    result=evaluate(case,run,[prior])
    assert result['status']=='review' and result['business_calls']==0 and result['inherited_sources']==1
    for invalid in ({**prior,'conversation_id':'other'},{**prior,'ended_at':'2026-11-13T08:00:00Z'},{**prior,'id':'run2'}):
        try:evaluate(case,run,[invalid])
        except ValueError:pass
        else:raise AssertionError('foreign/future context accepted')


def test_wrong_resource_and_failed_calls_are_counted():
    case,run=fixture();case={**case,'resources':['list'],'max_business_calls':1}
    run['progress'].append({'id':'failed','kind':'tool','text':'业务查询未完成','detail':'{"scope":"airesults","resource":"case"}\n查询失败'})
    result=evaluate(case,run)
    assert result['business_calls']==2
    assert {'查询次数','业务资源选择'} <= {c['name'] for c in result['checks'] if c['status']=='fail'}

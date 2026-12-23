"""可视化回复由模型直接写 OpenUI Lang，服务端不改写。"""
import re

from api.reply_visuals import VISUAL_INSTRUCTIONS


def test_prompt_examples_are_written_the_way_the_page_draws_them():
    examples = VISUAL_INSTRUCTIONS.split('示例一（', 1)[1]
    blocks = re.findall(r'^```visual ocean\n(.*?)^```$', examples, re.S | re.M)
    assert len(blocks) == 2 and '{{' not in examples and '```data' not in examples
    for block in blocks:
        lines = block.strip().splitlines()
        assert lines[0].startswith('root = Card([')
        names = [line.split(' = ')[0] for line in lines]
        assert all(any(re.search(rf'\b{name}\b', line.split(' = ', 1)[1]) for line in lines) for name in names[1:])


def test_text_replies_get_follow_ups_with_four_exceptions():
    section = VISUAL_INSTRUCTIONS.split('# 追问', 1)[1].split('# 可视化的写法', 1)[0]
    assert section.count('\n- ') == 4
    block, = re.findall(r'^```visual ocean\n(.*?)^```$', section, re.S | re.M)
    assert block.splitlines()[0] == 'root = Card([next])' and block.count('FollowUpItem(') == 2

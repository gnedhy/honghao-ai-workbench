"""可视化回复由模型直接写 OpenUI Lang，服务端不改写。"""
import re

from api.reply_visuals import VISUAL_INSTRUCTIONS


def test_prompt_example_is_written_the_way_the_page_draws_it():
    example = VISUAL_INSTRUCTIONS.split('示例（')[1].split('\n', 1)[1]
    block = re.search(r'```visual ocean\n(.*?)```$', example, re.S)[1].strip().splitlines()
    assert block[0].startswith('root = Card([') and '{{' not in example and '```data' not in example
    names = [line.split(' = ')[0] for line in block]
    assert all(any(re.search(rf'\b{name}\b', line.split(' = ', 1)[1]) for line in block) for name in names[1:])

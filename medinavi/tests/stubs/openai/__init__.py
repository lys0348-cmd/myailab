"""시험용 OpenAI 대역: 시험이 output(dict)을 정해 주면 그 값으로 응답 모델을 만든다.
- errors: 호출할 때마다 앞에서부터 하나씩 꺼내 예외를 낸다 (비어 있으면 정상 응답).
- output = None: 답이 잘려 output_parsed가 없는 응답(status='incomplete')을 흉내 낸다.
"""

output = {}
last = {}
errors = []
calls = []


class OpenAIError(Exception):
    pass


class APIConnectionError(OpenAIError):
    pass


class APITimeoutError(APIConnectionError):
    pass


class _Usage:
    input_tokens = 900
    output_tokens = 1200


class _Responses:
    async def parse(self, *, model, instructions, input, text_format, store, max_output_tokens):
        last.update(model=model, instructions=instructions, input=input, max_output_tokens=max_output_tokens)
        calls.append(max_output_tokens)
        if errors:
            raise errors.pop(0)

        class Result:
            output_parsed = None if output is None else text_format(**output)
            status = "incomplete" if output is None else "completed"
            incomplete_details = type("Details", (), {"reason": "max_output_tokens"})() if output is None else None
            usage = _Usage()
        return Result()


class AsyncOpenAI:
    def __init__(self, *, api_key, timeout, max_retries):
        last.update(timeout=timeout, max_retries=max_retries)
        self.responses = _Responses()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

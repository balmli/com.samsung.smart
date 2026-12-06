# Encrypted driver rejects UA/QA model names

Status: Fix implemented — [GitHub issue #77](https://github.com/balmli/com.samsung.smart/issues/77), [PR #80](https://github.com/balmli/com.samsung.smart/pull/80)

Area: Retained `SamsungEncrypted` driver model check (change approved by the maintainer)

## Problem

A UA55JU6700 (2015 JU series, Asia/Australia) is rejected with "Only H, HU, J, JU and JS models are supported with this driver."

## Source posts

- [#682](https://community.homey.app/t/app-pro-samsung-smarttv/10019/682)

## Evidence and fix

`modelClass()` only accepted `U`, `E` or `N` before the screen size. The prefix class now also accepts `A`; covered by the `region prefixes` test in `test/test_model_class.ts`. Not tested on hardware.

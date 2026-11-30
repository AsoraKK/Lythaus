# lythaus_api_client.model.EmailVerificationRequest

## Load the model package
```dart
import 'package:lythaus_api_client/api.dart';
```

## Properties
Name | Type | Description | Notes
------------ | ------------- | ------------- | -------------
**token** | **String** | Single-use opaque email-verification token. |
**password** | **String** | Mailbox owner chooses the usable credential here, preventing activation of an attacker-chosen pre-registration password. Unicode code points are preserved, not normalized. |
**email** | **String** | Required for a waitlist invitation. Ordinary verification links accept token and password alone. If supplied, the address must match the challenge. | [optional]

[[Back to Model list]](../README.md#documentation-for-models) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to README]](../README.md)

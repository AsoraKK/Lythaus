# lythaus_api_client.model.WaitlistAdminResponse

## Load the model package
```dart
import 'package:lythaus_api_client/api.dart';
```

## Properties
Name | Type | Description | Notes
------------ | ------------- | ------------- | -------------
**items** | [**BuiltList&lt;WaitlistAdminItem&gt;**](WaitlistAdminItem.md) |  |
**inviteFeatureEnabled** | **bool** | Whether the invitation schema and send flow are enabled for this admin environment. | [optional]
**manualStatusEnabled** | **bool** | Whether authorized administrators can record a manual waitlist status without sending an invitation. | [optional]
**nextCursor** | **String** |  |
**summary** | [**WaitlistAdminResponseSummary**](WaitlistAdminResponseSummary.md) |  |

[[Back to Model list]](../README.md#documentation-for-models) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to README]](../README.md)

# lythaus_api_client.model.Post

## Load the model package
```dart
import 'package:lythaus_api_client/api.dart';
```

## Properties
Name | Type | Description | Notes
------------ | ------------- | ------------- | -------------
**id** | **String** |  |
**authorId** | **String** |  |
**published** | **bool** | True when the member app has published this revision. | [optional]
**moderationState** | **String** |  | [optional]
**content** | **String** |  |
**contentType** | **String** |  |
**mediaUrls** | **BuiltList&lt;String&gt;** |  | [optional]
**topics** | **BuiltList&lt;String&gt;** |  | [optional]
**visibility** | **String** |  |
**isNews** | **bool** |  |
**source_** | [**NewsSourceMetadata**](NewsSourceMetadata.md) |  | [optional]
**clusterId** | **String** |  | [optional]
**authorship** | [**PublicAuthorship**](PublicAuthorship.md) |  |
**createdAt** | [**DateTime**](DateTime.md) |  |
**updatedAt** | [**DateTime**](DateTime.md) |  |

[[Back to Model list]](../README.md#documentation-for-models) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to README]](../README.md)

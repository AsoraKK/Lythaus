# lythaus_api_client.api.PostsApi

## Load the API package
```dart
import 'package:lythaus_api_client/api.dart';
```

All URIs are relative to *https://api.lythaus.co/api*

Method | HTTP request | Description
------------- | ------------- | -------------
[**commentsDelete**](PostsApi.md#commentsdelete) | **DELETE** /comments/{commentId} | Delete my comment
[**commentsReplace**](PostsApi.md#commentsreplace) | **PUT** /comments/{commentId} | Replace my comment body
[**commentsUpdate**](PostsApi.md#commentsupdate) | **PATCH** /comments/{commentId} | Partially update my comment body
[**postsCommentsCreate**](PostsApi.md#postscommentscreate) | **POST** /posts/{postId}/comments | Submit a comment or linked reply
[**postsCommentsList**](PostsApi.md#postscommentslist) | **GET** /posts/{postId}/comments | List publicly visible comments
[**postsCreate**](PostsApi.md#postscreate) | **POST** /posts | Create a post with moderation and AI authenticity checks
[**postsDelete**](PostsApi.md#postsdelete) | **DELETE** /posts/{id} | Soft-delete a post owned by the authenticated user
[**postsGet**](PostsApi.md#postsget) | **GET** /posts/{id} | Get a post by ID
[**postsOwnerView**](PostsApi.md#postsownerview) | **GET** /posts/{postId}/owner-view | Read the author&#39;s own allowed or pending post
[**postsReplace**](PostsApi.md#postsreplace) | **PUT** /posts/{id} | Replace editable post fields after publication checks
[**postsUpdate**](PostsApi.md#postsupdate) | **PATCH** /posts/{id} | Update a post with moderation and AI authenticity checks
[**usersMePostsList**](PostsApi.md#usersmepostslist) | **GET** /users/me/posts | List my own published and pending posts


# **commentsDelete**
> CommentDeleteResponse commentsDelete(commentId, idempotencyKey)

Delete my comment

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String commentId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.commentsDelete(commentId, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->commentsDelete: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **commentId** | **String**|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**CommentDeleteResponse**](CommentDeleteResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **commentsReplace**
> CommentUpdateResponse commentsReplace(commentId, commentUpdateRequest, idempotencyKey)

Replace my comment body

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String commentId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final CommentUpdateRequest commentUpdateRequest = ; // CommentUpdateRequest |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.commentsReplace(commentId, commentUpdateRequest, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->commentsReplace: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **commentId** | **String**|  |
 **commentUpdateRequest** | [**CommentUpdateRequest**](CommentUpdateRequest.md)|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**CommentUpdateResponse**](CommentUpdateResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **commentsUpdate**
> CommentUpdateResponse commentsUpdate(commentId, commentUpdateRequest, idempotencyKey)

Partially update my comment body

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String commentId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final CommentUpdateRequest commentUpdateRequest = ; // CommentUpdateRequest |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.commentsUpdate(commentId, commentUpdateRequest, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->commentsUpdate: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **commentId** | **String**|  |
 **commentUpdateRequest** | [**CommentUpdateRequest**](CommentUpdateRequest.md)|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**CommentUpdateResponse**](CommentUpdateResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsCommentsCreate**
> CommentSubmission postsCommentsCreate(postId, commentCreateRequest, idempotencyKey)

Submit a comment or linked reply

Every comment and reply goes through OpenAI Moderation. At 250 or more trimmed Unicode graphemes a separate Lythaus authorship check must also pass. Passing member comments publish automatically.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String postId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final CommentCreateRequest commentCreateRequest = ; // CommentCreateRequest |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.postsCommentsCreate(postId, commentCreateRequest, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsCommentsCreate: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **postId** | **String**|  |
 **commentCreateRequest** | [**CommentCreateRequest**](CommentCreateRequest.md)|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**CommentSubmission**](CommentSubmission.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsCommentsList**
> CommentPage postsCommentsList(postId, cursor, limit, view, sort, conversationId, targetId, refresh, revalidateIds, revalidationOnly)

List publicly visible comments

Only allowed comments with currently eligible posts and ancestors are returned. Anonymous callers may read public posts; members receive relationship filtering. The conversations view pages top-level comments, newest by default. A conversationId pages its replies chronologically, preserving immediate parentId links at every level while visual depth stays capped at one. Deleted allowed ancestors remain tombstones; hidden or blocked ancestors withhold their descendants. Cursors bind the post, sort, view, conversation and microsecond snapshot. Refresh starts a new root snapshot; refresh=true with a reply tail cursor explicitly checks for newer replies. Most relevant is unavailable until trusted comment usefulness signals are validated.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String postId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String cursor = cursor_example; // String | Opaque keyset cursor returned by the preceding page.
final int limit = 56; // int |
final String view = view_example; // String | Omit for the legacy flat chronological list.
final String sort = sort_example; // String | Sort top-level conversations. Replies remain chronological. Most relevant returns 503.
final String conversationId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String targetId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String | Resolve one exact visible comment and its canonical conversation; cannot be combined with a cursor.
final bool refresh = true; // bool | Start a fresh reply snapshot after the supplied tail cursor. Requires conversationId.
final String revalidateIds = revalidateIds_example; // String | Comma-separated cached root/reply UUIDs, at most 100 per request. Requires conversationId. Include the canonical root ID to revalidate its current body/tombstone and visible reply count independently of the tail cursor.
final bool revalidationOnly = true; // bool | Return only revalidation data without fetching a new reply page. Requires conversationId and revalidateIds; cannot be combined with a cursor or targetId.

try {
    final response = api.postsCommentsList(postId, cursor, limit, view, sort, conversationId, targetId, refresh, revalidateIds, revalidationOnly);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsCommentsList: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **postId** | **String**|  |
 **cursor** | **String**| Opaque keyset cursor returned by the preceding page. | [optional]
 **limit** | **int**|  | [optional] [default to 25]
 **view** | **String**| Omit for the legacy flat chronological list. | [optional]
 **sort** | **String**| Sort top-level conversations. Replies remain chronological. Most relevant returns 503. | [optional]
 **conversationId** | **String**|  | [optional]
 **targetId** | **String**| Resolve one exact visible comment and its canonical conversation; cannot be combined with a cursor. | [optional]
 **refresh** | **bool**| Start a fresh reply snapshot after the supplied tail cursor. Requires conversationId. | [optional]
 **revalidateIds** | **String**| Comma-separated cached root/reply UUIDs, at most 100 per request. Requires conversationId. Include the canonical root ID to revalidate its current body/tombstone and visible reply count independently of the tail cursor. | [optional]
 **revalidationOnly** | **bool**| Return only revalidation data without fetching a new reply page. Requires conversationId and revalidateIds; cannot be combined with a cursor or targetId. | [optional]

### Return type

[**CommentPage**](CommentPage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsCreate**
> Post postsCreate(createPostRequest, idempotencyKey)

Create a post with moderation and AI authenticity checks

Create a post for the authenticated user. An authorship disclosure is required. OpenAI moderates every submission before any authorship check. At 250 or more trimmed Unicode graphemes a separate Lythaus authorship check must also pass. Passing member posts publish automatically. A short caption never exempts an attachment from either check. This endpoint accepts text only. AI-assisted text may publish only when its normalised, trimmed body is at most 249 user-perceived Unicode characters and receives the categorical `AI-assisted` label. Use ai_assisted for any amount of generated text within that limit. AI-generated images and videos are prohibited.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final CreatePostRequest createPostRequest = {"body":"Local reporting from the community meeting.","declaredCreationMode":"human","geoScope":"community","placeId":"00000000-0000-4000-8000-000000000008"}; // CreatePostRequest |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.postsCreate(createPostRequest, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsCreate: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **createPostRequest** | [**CreatePostRequest**](CreatePostRequest.md)|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**Post**](Post.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsDelete**
> PostsDelete200Response postsDelete(id, idempotencyKey)

Soft-delete a post owned by the authenticated user

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.

try {
    final response = api.postsDelete(id, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsDelete: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |

### Return type

[**PostsDelete200Response**](PostsDelete200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsGet**
> PostsGet200Response postsGet(id, idempotencyKey)

Get a post by ID

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String id = id_example; // String |
final String idempotencyKey = idempotencyKey_example; // String | Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection.

try {
    final response = api.postsGet(id, idempotencyKey);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsGet: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Optional caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. If omitted, the mutation executes without replay protection. | [optional]

### Return type

[**PostsGet200Response**](PostsGet200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsOwnerView**
> PostsOwnerView200Response postsOwnerView(postId)

Read the author's own allowed or pending post

Known-ID author-bound read. Public post/feed filters are unchanged; guests and other users never receive pending bodies.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String postId = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |

try {
    final response = api.postsOwnerView(postId);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsOwnerView: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **postId** | **String**|  |

### Return type

[**PostsOwnerView200Response**](PostsOwnerView200Response.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsReplace**
> PostRevisionResponse postsReplace(id, idempotencyKey, updatePostRequest)

Replace editable post fields after publication checks

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String id = 38400000-8cf0-11bd-b23e-10b96e4ef00d; // String |
final String idempotencyKey = idempotencyKey_example; // String | Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed.
final UpdatePostRequest updatePostRequest = ; // UpdatePostRequest |

try {
    final response = api.postsReplace(id, idempotencyKey, updatePostRequest);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsReplace: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **idempotencyKey** | **String**| Required caller-generated replay key. Completed requests, including safe validation failures, replay the stored response. A fresh in-flight duplicate returns `idempotency_in_progress`; an aged or ambiguous claim returns `idempotency_outcome_unknown` and is never automatically re-executed. |
 **updatePostRequest** | [**UpdatePostRequest**](UpdatePostRequest.md)|  |

### Return type

[**PostRevisionResponse**](PostRevisionResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **postsUpdate**
> PostRevisionResponse postsUpdate(id, updatePostRequest)

Update a post with moderation and AI authenticity checks

Update a post owned by the caller. A body change requires a fresh declaredCreationMode; a visibility-only change preserves the stored declaration. The member app checks each changed revision before publishing it. A failed check leaves the prior revision in place.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final String id = id_example; // String |
final UpdatePostRequest updatePostRequest = {"body":"Corrected local reporting from the community meeting.","declaredCreationMode":"human"}; // UpdatePostRequest |

try {
    final response = api.postsUpdate(id, updatePostRequest);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->postsUpdate: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **id** | **String**|  |
 **updatePostRequest** | [**UpdatePostRequest**](UpdatePostRequest.md)|  |

### Return type

[**PostRevisionResponse**](PostRevisionResponse.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: application/json
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

# **usersMePostsList**
> OwnerTimelinePage usersMePostsList(limit, cursor)

List my own published and pending posts

Returns a private cursor-paginated timeline for the active author. Deleted, blocked, unsupported generated, or other users' posts are never returned.

### Example
```dart
import 'package:lythaus_api_client/api.dart';

final api = LythausApiClient().getPostsApi();
final int limit = 56; // int |
final String cursor = cursor_example; // String |

try {
    final response = api.usersMePostsList(limit, cursor);
    print(response);
} catch on DioException (e) {
    print('Exception when calling PostsApi->usersMePostsList: $e\n');
}
```

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **limit** | **int**|  | [optional] [default to 8]
 **cursor** | **String**|  | [optional]

### Return type

[**OwnerTimelinePage**](OwnerTimelinePage.md)

### Authorization

[bearerAuth](../README.md#bearerAuth)

### HTTP request headers

 - **Content-Type**: Not defined
 - **Accept**: application/json

[[Back to top]](#) [[Back to API list]](../README.md#documentation-for-api-endpoints) [[Back to Model list]](../README.md#documentation-for-models) [[Back to README]](../README.md)

//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/private_case.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'community_appeals_mine200_response.g.dart';

/// CommunityAppealsMine200Response
///
/// Properties:
/// * [items]
@BuiltValue()
abstract class CommunityAppealsMine200Response implements Built<CommunityAppealsMine200Response, CommunityAppealsMine200ResponseBuilder> {
  @BuiltValueField(wireName: r'items')
  BuiltList<PrivateCase> get items;

  CommunityAppealsMine200Response._();

  factory CommunityAppealsMine200Response([void updates(CommunityAppealsMine200ResponseBuilder b)]) = _$CommunityAppealsMine200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(CommunityAppealsMine200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<CommunityAppealsMine200Response> get serializer => _$CommunityAppealsMine200ResponseSerializer();
}

class _$CommunityAppealsMine200ResponseSerializer implements PrimitiveSerializer<CommunityAppealsMine200Response> {
  @override
  final Iterable<Type> types = const [CommunityAppealsMine200Response, _$CommunityAppealsMine200Response];

  @override
  final String wireName = r'CommunityAppealsMine200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    CommunityAppealsMine200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'items';
    yield serializers.serialize(
      object.items,
      specifiedType: const FullType(BuiltList, [FullType(PrivateCase)]),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    CommunityAppealsMine200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required CommunityAppealsMine200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'items':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(PrivateCase)]),
          ) as BuiltList<PrivateCase>;
          result.items.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  CommunityAppealsMine200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = CommunityAppealsMine200ResponseBuilder();
    final serializedList = (serialized as Iterable<Object?>).toList();
    final unhandled = <Object?>[];
    _deserializeProperties(
      serializers,
      serialized,
      specifiedType: specifiedType,
      serializedList: serializedList,
      unhandled: unhandled,
      result: result,
    );
    return result.build();
  }
}

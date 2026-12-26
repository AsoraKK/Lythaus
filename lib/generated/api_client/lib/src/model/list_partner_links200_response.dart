//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:built_value/json_object.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'list_partner_links200_response.g.dart';

/// ListPartnerLinks200Response
///
/// Properties:
/// * [claimsEnabled]
/// * [links]
/// * [receipts]
@BuiltValue()
abstract class ListPartnerLinks200Response implements Built<ListPartnerLinks200Response, ListPartnerLinks200ResponseBuilder> {
  @BuiltValueField(wireName: r'claimsEnabled')
  bool get claimsEnabled;

  @BuiltValueField(wireName: r'links')
  BuiltList<JsonObject> get links;

  @BuiltValueField(wireName: r'receipts')
  BuiltList<JsonObject> get receipts;

  ListPartnerLinks200Response._();

  factory ListPartnerLinks200Response([void updates(ListPartnerLinks200ResponseBuilder b)]) = _$ListPartnerLinks200Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ListPartnerLinks200ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ListPartnerLinks200Response> get serializer => _$ListPartnerLinks200ResponseSerializer();
}

class _$ListPartnerLinks200ResponseSerializer implements PrimitiveSerializer<ListPartnerLinks200Response> {
  @override
  final Iterable<Type> types = const [ListPartnerLinks200Response, _$ListPartnerLinks200Response];

  @override
  final String wireName = r'ListPartnerLinks200Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ListPartnerLinks200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'claimsEnabled';
    yield serializers.serialize(
      object.claimsEnabled,
      specifiedType: const FullType(bool),
    );
    yield r'links';
    yield serializers.serialize(
      object.links,
      specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
    );
    yield r'receipts';
    yield serializers.serialize(
      object.receipts,
      specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ListPartnerLinks200Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ListPartnerLinks200ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'claimsEnabled':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.claimsEnabled = valueDes;
          break;
        case r'links':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
          ) as BuiltList<JsonObject>;
          result.links.replace(valueDes);
          break;
        case r'receipts':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(BuiltList, [FullType(JsonObject)]),
          ) as BuiltList<JsonObject>;
          result.receipts.replace(valueDes);
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ListPartnerLinks200Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ListPartnerLinks200ResponseBuilder();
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

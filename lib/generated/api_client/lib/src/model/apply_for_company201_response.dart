//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:lythaus_api_client/src/model/apply_for_company201_response_account.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';

part 'apply_for_company201_response.g.dart';

/// ApplyForCompany201Response
///
/// Properties:
/// * [account]
/// * [canPromote]
@BuiltValue()
abstract class ApplyForCompany201Response implements Built<ApplyForCompany201Response, ApplyForCompany201ResponseBuilder> {
  @BuiltValueField(wireName: r'account')
  ApplyForCompany201ResponseAccount get account;

  @BuiltValueField(wireName: r'canPromote')
  bool get canPromote;

  ApplyForCompany201Response._();

  factory ApplyForCompany201Response([void updates(ApplyForCompany201ResponseBuilder b)]) = _$ApplyForCompany201Response;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ApplyForCompany201ResponseBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ApplyForCompany201Response> get serializer => _$ApplyForCompany201ResponseSerializer();
}

class _$ApplyForCompany201ResponseSerializer implements PrimitiveSerializer<ApplyForCompany201Response> {
  @override
  final Iterable<Type> types = const [ApplyForCompany201Response, _$ApplyForCompany201Response];

  @override
  final String wireName = r'ApplyForCompany201Response';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ApplyForCompany201Response object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
    yield r'account';
    yield serializers.serialize(
      object.account,
      specifiedType: const FullType(ApplyForCompany201ResponseAccount),
    );
    yield r'canPromote';
    yield serializers.serialize(
      object.canPromote,
      specifiedType: const FullType(bool),
    );
  }

  @override
  Object serialize(
    Serializers serializers,
    ApplyForCompany201Response object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    return _serializeProperties(serializers, object, specifiedType: specifiedType).toList();
  }

  void _deserializeProperties(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
    required List<Object?> serializedList,
    required ApplyForCompany201ResponseBuilder result,
    required List<Object?> unhandled,
  }) {
    for (var i = 0; i < serializedList.length; i += 2) {
      final key = serializedList[i] as String;
      final value = serializedList[i + 1];
      switch (key) {
        case r'account':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(ApplyForCompany201ResponseAccount),
          ) as ApplyForCompany201ResponseAccount;
          result.account.replace(valueDes);
          break;
        case r'canPromote':
          final valueDes = serializers.deserialize(
            value,
            specifiedType: const FullType(bool),
          ) as bool;
          result.canPromote = valueDes;
          break;
        default:
          unhandled.add(key);
          unhandled.add(value);
          break;
      }
    }
  }

  @override
  ApplyForCompany201Response deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ApplyForCompany201ResponseBuilder();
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
